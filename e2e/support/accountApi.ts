import { createHash, randomUUID } from 'node:crypto';
import {
  expect,
  type Locator,
  type Page,
  type Request,
  type Route,
} from '@playwright/test';
import {
  PASSWORD_PROBLEMS,
  type PasswordContext,
  passwordViolation,
} from '../../lib/account/passwordPolicy';
import type { ReturnView } from '../../lib/account/returnTypes';
import { withinAuthority } from '../../lib/account/staffTypes';
import { solidPng } from './imageFixtures';

/**
 * The account API as the E2E suites see it (FC 028 F2): `/v1/auth/*` and `/v1/account/*`,
 * `/v1/admin/*` intercepted in the browser, with a session that only opens after the right code,
 * so no test ever reaches production. Sign-in asks for a solved anti-bot challenge and honours a
 * remembered device (FC 028 Enmienda 1, E1 and E2), as the real API does. Shared by account.spec.ts, a11y.spec.ts and
 * responsive.spec.ts (signed out by default). FC 042: sign-up, «¿Olvidaste tu contraseña?» and
 * the reset through {@link E2E_RESET_TOKEN}, refusing a new password with the shared policy, as
 * the API does. Enmienda 2: `reset-password/check` names the account of that link.
 * FC 072 F2: the owner persona gets `/v1/admin/users` and `/v1/admin/roles`, which keeps its accounts in memory, never
 * changes the owner's and answers everyone else 403, as the API does. FC 089 F1: the admin persona
 * gets the same two, and the roles answer it with the gates of 089 T1.1 and T1.2.
 * FC 029 F3d: {@link mockCatalogApi} stands in for the catalog backoffice and records every image
 * the browser uploads, with the size it really has.
 */

/** The code every challenge of the interceptor accepts. */
export const E2E_CODE = '482913';

const CHALLENGE = 'c0000000-0000-4000-8000-000000000001';

export const E2E_ORDER = 'YEK-2026-E2E00001';

/** The only reset link the interceptor accepts (FC 042). */
export const E2E_RESET_TOKEN = 'e'.repeat(64);

/** The account {@link E2E_RESET_TOKEN} resets, as `reset-password/check` names it (Enmienda 2). */
const RESET_ACCOUNT = { email: 'ana@example.test', fullName: 'Ana E2E' };

/** The 400 of a new password that breaks the policy, or null when it passes. */
function weakPassword(
  route: Route,
  password: unknown,
  context: PasswordContext
) {
  const broken = passwordViolation(String(password), context);
  return broken === null
    ? null
    : problem(route, 400, PASSWORD_PROBLEMS[broken]);
}

/** A small anti-bot challenge (secret number 42) the browser solves for real. */
const SALT = 'e2e0salt?expires=4102444800';
const BOT = {
  algorithm: 'SHA-256',
  challenge: createHash('sha256').update(`${SALT}42`).digest('hex'),
  maxnumber: 1000,
  salt: SALT,
  signature: 'e'.repeat(64),
};

/** Whether a request carries the solution of `BOT`. */
function solved(altcha: unknown): boolean {
  try {
    const solution = JSON.parse(
      Buffer.from(String(altcha), 'base64').toString('utf8')
    ) as { challenge?: string; number?: number };
    return solution.challenge === BOT.challenge && solution.number === 42;
  } catch {
    return false;
  }
}

const SUMMARY = {
  orderNumber: E2E_ORDER,
  status: 'PAID',
  method: 'CARD',
  itemsTotalMxnCents: 485000,
  shippingTotalMxnCents: 15000,
  totalMxnCents: 500000,
  createdAt: '2026-11-01T16:00:00.000Z',
  expiresAt: '2026-11-01T17:00:00.000Z',
  paidAt: '2026-11-01T16:05:00.000Z',
  isTest: true,
};

const DETAIL = {
  ...SUMMARY,
  // FC 068: an order that has not shipped has no parcel.
  fulfillment: null,
  carrier: null,
  trackingNumber: null,
  trackingUrl: null,
  shippedAt: null,
  deliveredAt: null,
  lines: [
    {
      sku: 'E2E-0001',
      // FC 111 A4: the API names the product, as the catalog does.
      nameEs: 'Arnés alpino E2E',
      nameEn: 'E2E alpine harness',
      quantity: 1,
      unitPriceMxnCents: 485000,
      lineTotalMxnCents: 485000,
      // FC 073: the line sold with the right to return it, and no unit asked yet.
      allowsReturn: true,
      returnedQuantity: 0,
    },
  ],
  paymentEvents: [
    {
      processor: 'STRIPE',
      eventType: 'checkout.session.completed',
      processorStatus: 'paid',
      amountMxnCents: 500000,
      resultingStatus: 'PAID',
      isAlert: false,
      receivedAt: '2026-11-01T16:05:00.000Z',
    },
  ],
};

/** Who signs in: a buyer, staff with the panel, an administrator (FC 089) or the owner. */
type Persona = 'buyer' | 'staff' | 'admin' | 'owner';

const OWNER_ID = 'd0000000-0000-4000-8000-000000000003';

/** The consoles the administrator persona reaches. */
const ADMIN_CONSOLES = ['/v1/admin/users', '/v1/admin/roles'];

/** What the administrator persona holds: the operation of the orders and the panel of the staff. */
const ADMIN_PERMISSIONS = [
  'account:self',
  'orders:read',
  'orders:manage',
  'users:manage',
  'sellers:manage',
];

const USERS: Record<Persona, object> = {
  buyer: {
    id: 'b0000000-0000-4000-8000-000000000001',
    email: 'ana@example.test',
    fullName: 'Ana E2E',
    roles: ['customer'],
    permissions: ['account:self'],
  },
  staff: {
    id: 'c0000000-0000-4000-8000-000000000002',
    email: 'luis@example.test',
    fullName: 'Luis E2E',
    roles: ['staff_orders'],
    permissions: ['account:self', 'orders:read'],
  },
  admin: {
    id: 'd0000000-0000-4000-8000-000000000004',
    email: 'zoe@example.test',
    fullName: 'Zoe E2E',
    roles: ['admin', 'customer'],
    permissions: ADMIN_PERMISSIONS,
  },
  owner: {
    id: OWNER_ID,
    email: 'owner@example.test',
    fullName: 'GrayMan',
    roles: ['owner'],
    permissions: [
      'account:self',
      'audit:read',
      'catalog:write',
      'orders:read',
      'orders:manage',
      'shipping:manage',
      'users:manage',
      'sellers:manage',
      'roles:manage',
      'returns:view',
      'returns:prepare',
      'returns:confirm',
      'pos:sell',
      'pos:shift',
      'pos:supervisor',
      'invoices:read',
      'invoices:upload',
      'invoices:request',
      'inventory:read',
      'inventory:write',
      'pricing:read',
      'pricing:write',
      'crm:read',
      'crm:write',
      'campaigns:read',
      'campaigns:write',
      'reviews:moderate',
      'orders:retention',
      'mail:templates',
    ],
  },
};

/** An account of the staff panel (FC 044, FC 072). */
interface StaffAccount {
  id: string;
  email: string;
  fullName: string;
  roles: string[];
  isActive: boolean;
  totpEnabled: boolean;
  createdAt: string;
}

/** The accounts `/v1/admin/users` starts with: the owner and one administrator. */
const staffAccounts = (): StaffAccount[] => [
  {
    id: OWNER_ID,
    email: 'owner@example.test',
    fullName: 'GrayMan',
    roles: ['customer', 'owner'],
    isActive: true,
    totpEnabled: true,
    createdAt: '2026-11-11T18:00:00.000Z',
  },
  {
    id: 'd0000000-0000-4000-8000-000000000004',
    email: 'zoe@example.test',
    fullName: 'Zoe E2E',
    roles: ['admin', 'customer'],
    isActive: true,
    totpEnabled: true,
    createdAt: '2026-11-11T18:05:00.000Z',
  },
];

/** A role of the panel with its permissions (FC 072). */
interface StaffRole {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  isSystem: boolean;
  assignableByAdmin: boolean;
  permissions: string[];
}

/** The permissions the matrix is made of, as the API names them. */
const STAFF_CATALOG = [
  'account:self',
  'orders:manage',
  'orders:read',
  'returns:view',
  'roles:manage',
  'sellers:manage',
  'users:manage',
];

/** The roles `/v1/admin/roles` starts with: the owner's, the administrator's and the two of the staff. */
const staffRoles = (): StaffRole[] =>
  [
    ['owner', 'Dueño', true, false, STAFF_CATALOG],
    ['customer', 'Cliente', true, false, ['account:self']],
    [
      'admin',
      'Administrador',
      false,
      false,
      ['account:self', 'orders:read', 'users:manage'],
    ],
    [
      'staff_orders',
      'Vendedor',
      false,
      true,
      ['account:self', 'orders:manage', 'orders:read'],
    ],
    ['staff_catalog', 'Staff · Catálogo', false, true, ['account:self']],
  ].map(([id, name, isSystem, assignableByAdmin, permissions]) => ({
    id: id as string,
    name: name as string,
    description: null,
    isActive: true,
    isSystem: isSystem as boolean,
    assignableByAdmin: assignableByAdmin as boolean,
    permissions: permissions as string[],
  }));

/**
 * Why the API refuses a write of an administrator on the roles (FC 089 T1.1 F E, T1.2 S D E), or
 * null when it may: a role of the system is protected, only a role of support it may give is in
 * its scope, and every permission, held and asked, must be its own and not of government.
 */
function adminRefusal(body: Record<string, unknown>, role?: StaffRole) {
  if (role?.isSystem) return 'SYSTEM_ROLE_PROTECTED';
  const outOfScope =
    body.assignableByAdmin === false ||
    (role !== undefined && (role.id === 'admin' || !role.assignableByAdmin));
  if (outOfScope) return 'ADMIN_SCOPE_FORBIDDEN';
  const asked = Array.isArray(body.permissions)
    ? (body.permissions as string[])
    : [];
  return withinAuthority(ADMIN_PERMISSIONS, [
    ...(role?.permissions ?? []),
    ...asked,
  ])
    ? null
    : 'PERMISSION_ESCALATION_FORBIDDEN';
}

/**
 * `/v1/admin/roles` for the owner and an administrator (FC 072 T1.2, FC 089 T1.1, T1.2): the roles
 * with the catalog of the matrix, a role of support that is created, and the changes of a role and
 * its permissions. Writes need an Idempotency-Key, a role of the system is protected and an
 * administrator only acts downwards.
 */
function answerRoles(route: Route, roles: StaffRole[], actor: Persona) {
  const request = route.request();
  const method = request.method();
  if (method === 'GET') {
    return json(route, 200, { items: roles, catalog: STAFF_CATALOG });
  }
  if (!request.headers()['idempotency-key']) {
    return problem(route, 400, 'IDEMP_KEY_MISSING');
  }
  const body = request.postDataJSON() as Record<string, unknown>;
  const id = new URL(request.url()).pathname.split('/').pop();
  const role = roles.find((candidate) => candidate.id === id);
  const refused =
    actor === 'admin' &&
    adminRefusal(body, method === 'POST' ? undefined : role);
  if (refused) return problem(route, 403, refused);
  if (method === 'POST') {
    if (roles.some((candidate) => candidate.id === body.id)) {
      return problem(route, 409, 'ROLE_ALREADY_EXISTS');
    }
    const created: StaffRole = {
      id: String(body.id),
      name: String(body.name),
      description:
        typeof body.description === 'string' ? body.description : null,
      isActive: true,
      isSystem: false,
      assignableByAdmin: body.assignableByAdmin !== false,
      permissions: [...(body.permissions as string[])].sort(),
    };
    roles.push(created);
    return json(route, 201, created);
  }
  if (!role) return problem(route, 404, 'ROLE_NOT_FOUND');
  if (role.isSystem) return problem(route, 403, 'SYSTEM_ROLE_PROTECTED');
  if (Array.isArray(body.permissions)) {
    role.permissions = [...(body.permissions as string[])].sort();
  }
  if (typeof body.isActive === 'boolean') role.isActive = body.isActive;
  if (typeof body.assignableByAdmin === 'boolean') {
    role.assignableByAdmin = body.assignableByAdmin;
  }
  return json(route, 200, role);
}

/**
 * `/v1/admin/users` for the owner (FC 072 T1.1, T2.1): writes need an Idempotency-Key, the
 * owner's account is immutable, a person already in the staff is a conflict and the roles that
 * come with a write replace the ones an account held. A new invitation is {@link answerResend}.
 */
function answerStaff(route: Route, accounts: StaffAccount[]) {
  const request = route.request();
  const method = request.method();
  if (method === 'GET') return json(route, 200, { items: accounts });
  if (!request.headers()['idempotency-key']) {
    return problem(route, 400, 'IDEMP_KEY_MISSING');
  }
  const body = request.postDataJSON() as Record<string, unknown>;
  const path = new URL(request.url()).pathname.split('/');
  if (path.at(-1) === 'resend-invite') {
    return answerResend(route, accounts, path.at(-2));
  }
  if (method === 'POST') {
    const email = String(body.email).trim().toLowerCase();
    const taken = accounts.find((account) => account.email === email);
    if (taken) {
      return taken.id === OWNER_ID
        ? problem(route, 403, 'OWNER_IMMUTABLE')
        : problem(route, 409, 'STAFF_ALREADY_EXISTS');
    }
    const created: StaffAccount = {
      id: `d0000000-0000-4000-8000-0000000000${accounts.length + 10}`,
      email,
      fullName: String(body.fullName),
      roles: ['customer', ...(body.roles as string[])].sort(),
      isActive: true,
      totpEnabled: false,
      createdAt: '2026-11-11T19:00:00.000Z',
    };
    accounts.push(created);
    return json(route, 201, created);
  }
  const id = path.at(-1);
  if (id === OWNER_ID) return problem(route, 403, 'OWNER_IMMUTABLE');
  const account = accounts.find((candidate) => candidate.id === id);
  if (!account) return problem(route, 404, 'USER_NOT_FOUND');
  if (typeof body.isActive === 'boolean') account.isActive = body.isActive;
  if (Array.isArray(body.roles)) {
    account.roles = ['customer', ...(body.roles as string[])].sort();
  }
  return json(route, 200, account);
}

/**
 * `POST /v1/admin/users/:id/resend-invite` (FC 100 O1): a new invitation goes only to an active
 * account of the staff that has not finished joining; the owner's is immutable.
 */
function answerResend(
  route: Route,
  accounts: readonly StaffAccount[],
  id: string | undefined
) {
  if (id === OWNER_ID) return problem(route, 403, 'OWNER_IMMUTABLE');
  const account = accounts.find((candidate) => candidate.id === id);
  if (!account) return problem(route, 404, 'USER_NOT_FOUND');
  if (!account.isActive) return problem(route, 409, 'STAFF_INACTIVE');
  if (account.totpEnabled) {
    return problem(route, 409, 'STAFF_ALREADY_ONBOARDED');
  }
  return json(route, 200, account);
}

/**
 * The recovery of a second factor (FC 083), judged in the order of the API: the owner's code, an
 * account of the staff, the account itself and that its factor is on. Turning it off ends every
 * session and remembered device of the customer.
 */
function answerRecovery(
  route: Route,
  customer: E2eSecurity,
  staff: readonly StaffAccount[]
) {
  const request = route.request();
  if (!request.headers()['idempotency-key']) {
    return problem(route, 400, 'IDEMP_KEY_MISSING');
  }
  const body = request.postDataJSON() as Record<string, string>;
  if (body.ownerTotpCode !== E2E_CODE) {
    return problem(route, 400, 'INVALID_OWNER_STEPUP_OR_REASON');
  }
  const email = body.targetEmail.toLowerCase();
  if (staff.some((account) => account.email === email)) {
    return problem(route, 400, 'STAFF_2FA_CANNOT_BE_RECOVERED');
  }
  if (email !== 'ana@example.test') {
    return problem(route, 404, 'USER_NOT_FOUND');
  }
  if (!customer.twoFactor) return problem(route, 400, 'TOTP_NOT_ENABLED');
  customer.twoFactor = false;
  customer.codes = false;
  customer.sessions = [];
  customer.devices = [];
  return json(route, 200, { success: true });
}

/** One state of the shipping console (FC 061) with its rate in cents. */
interface ShippingState {
  id: number;
  code: string;
  name: string;
  nameEn: string;
  cents: number;
}

/** Three states are enough to prove the console edits each one on its own. */
const SHIPPING_STATES: readonly ShippingState[] = [
  {
    id: 1,
    code: 'AGU',
    name: 'Aguascalientes',
    nameEn: 'Aguascalientes',
    cents: 15000,
  },
  {
    id: 7,
    code: 'CMX',
    name: 'Ciudad de México',
    nameEn: 'Mexico City',
    cents: 15000,
  },
  {
    id: 32,
    code: 'ZAC',
    name: 'Zacatecas',
    nameEn: 'Zacatecas',
    cents: 15000,
  },
];

/** The shipping console view as `GET /v1/admin/shipping` answers it. */
function shippingView(
  states: ShippingState[],
  config: { free: boolean; threshold: number | null }
) {
  return {
    config: {
      strategyId: 2,
      isFreeShippingActive: config.free,
      freeShippingThresholdMxnCents: config.threshold,
    },
    strategies: [
      {
        id: 2,
        code: 'ZONE_RATE',
        nameEs: 'Tarifa por estado',
        nameEn: 'Rate by state',
        administrable: true,
      },
    ],
    classes: [],
    zones: states.map(({ id, code, name, nameEn }) => ({
      id,
      code,
      nameEs: name,
      nameEn,
    })),
    rules: states.map(({ id, cents }) => ({ zoneId: id, rateMxnCents: cents })),
  };
}

/**
 * `/v1/admin/shipping` for the owner (FC 061 T1.1, T1.2): the rates and free shipping live in
 * memory, writes need an Idempotency-Key, and the answer is the view after the change.
 */
function answerShipping(
  route: Route,
  states: ShippingState[],
  config: { free: boolean; threshold: number | null }
) {
  const request = route.request();
  if (request.method() === 'GET') {
    return json(route, 200, shippingView(states, config));
  }
  if (!request.headers()['idempotency-key']) {
    return problem(route, 400, 'IDEMP_KEY_MISSING');
  }
  const body = request.postDataJSON() as Record<string, unknown>;
  if (new URL(request.url()).pathname.endsWith('/rules')) {
    for (const rule of body.rules as {
      zoneId: number;
      rateMxnCents: number;
    }[]) {
      const state = states.find((candidate) => candidate.id === rule.zoneId);
      if (state) state.cents = rule.rateMxnCents;
    }
  } else {
    config.free = body.isFreeShippingActive === true;
    config.threshold = (body.freeShippingThresholdMxnCents as number) ?? null;
  }
  return json(route, 200, shippingView(states, config));
}

/** CORS of a credentialed request, as the real API answers the site's origin. */
const CORS = {
  'access-control-allow-origin': 'http://localhost:3100',
  'access-control-allow-credentials': 'true',
};

const json = (route: Route, status: number, body?: unknown) =>
  route.fulfill({
    status,
    contentType: status < 400 ? 'application/json' : 'application/problem+json',
    headers: CORS,
    body: body === undefined ? '' : JSON.stringify(body),
  });

/**
 * Answers the CORS preflight of a JSON POST (WebKit sends it through the interception;
 * Chromium does not), then hands every other request to `answer`.
 */
const withCors = (answer: (route: Route) => Promise<void>) => (route: Route) =>
  route.request().method() === 'OPTIONS'
    ? route.fulfill({
        status: 204,
        headers: {
          ...CORS,
          'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
          'access-control-allow-headers': 'content-type, idempotency-key',
        },
      })
    : answer(route);

const problem = (route: Route, status: number, detail: string) =>
  json(route, status, { type: 'about:blank', title: detail, status, detail });

/**
 * Ends the session from here on (FC 101 F1): every later request to the API answers
 * `401 SESSION_INVALID_OR_EXPIRED`, as the API does once a session expired or was revoked. It is
 * registered after {@link mockAccountApi}, so it answers first.
 *
 * @param page - The page whose session ends.
 */
export async function expireE2eSession(page: Page) {
  await page.route(
    'https://apiv1.yekora.mx/v1/**',
    withCors((route) => problem(route, 401, 'SESSION_INVALID_OR_EXPIRED'))
  );
}

/** The paths of the wishlist and the stock alerts (FC 093). */
const ENGAGEMENT_PATH =
  /^\/v1\/account\/(?:wishlist|stock-alerts)(?:\/[a-z0-9-]+)?$/;

/** The wishlist and the stock alerts of the buyer (FC 093): slug → when it was added. */
interface Engagement {
  wishlist: Map<string, string>;
  'stock-alerts': Map<string, string>;
}

/** The one product of the fixture that is out of stock, the only one an alert may be asked for. */
const E2E_OUT_OF_STOCK = 'e2e-tenis-trail';

/**
 * Answers `/v1/account/wishlist` and `/v1/account/stock-alerts` (FC 093): the list, an addition
 * that is the same asked twice, and a removal that is a 204 whether or not it was there. An alert
 * for a product that has units is refused with its code, as the API does.
 */
function answerEngagement(route: Route, state: Engagement) {
  const request = route.request();
  const [, , , list, slug] = new URL(request.url()).pathname.split('/');
  const rows = state[list as keyof Engagement];
  if (request.method() === 'GET') {
    return json(route, 200, {
      items: [...rows].reverse().map(([name, addedAt]) => ({
        slug: name,
        addedAt,
      })),
    });
  }
  if (request.method() === 'DELETE') {
    rows.delete(slug);
    return json(route, 204);
  }
  if (list === 'stock-alerts' && slug !== E2E_OUT_OF_STOCK) {
    return problem(route, 409, 'ENGAGEMENT_PRODUCT_INELIGIBLE');
  }
  rows.set(slug, new Date().toISOString());
  return json(route, 200, { saved: true });
}

/** FC 042: the routes that set a password or ask for a reset link, which keep no state. */
const PASSWORD_ROUTES: Record<
  string,
  (route: Route, body: Record<string, unknown>) => Promise<void>
> = {
  '/v1/auth/register': (route, body) =>
    solved(body.altcha)
      ? (weakPassword(route, body.password, {
          email: String(body.email),
          fullName: String(body.fullName),
        }) ?? json(route, 202, { status: 'accepted' }))
      : problem(route, 400, 'BOT_CHALLENGE_REQUIRED'),
  '/v1/auth/forgot-password': (route, body) =>
    solved(body.altcha)
      ? json(route, 200, { ok: true, message: 'neutral' })
      : problem(route, 400, 'BOT_CHALLENGE_REQUIRED'),
  '/v1/auth/reset-password/check': (route, body) =>
    body.token === E2E_RESET_TOKEN
      ? json(route, 200, RESET_ACCOUNT)
      : problem(route, 400, 'RESET_TOKEN_INVALID'),
  '/v1/auth/reset-password': (route, body) =>
    body.token === E2E_RESET_TOKEN
      ? (weakPassword(route, body.password, RESET_ACCOUNT) ??
        json(route, 200, { ok: true }))
      : problem(route, 400, 'RESET_TOKEN_INVALID'),
};

/** One address of the buyer's book, as the API answers it (FC 051). */
export interface E2eAddress {
  id: string;
  isDefault: boolean;
  isComplete: boolean;
  stateCode: string;
  postalCode: string;
  label: string | null;
  name: string | null;
  phone: string | null;
  street: string | null;
  exteriorNumber: string | null;
  interiorNumber: string | null;
  neighborhood: string | null;
  municipality: string | null;
  references: string | null;
}

/** An address of Ana in Zacatecas, whole, for a test to start with. */
export const E2E_HOME: E2eAddress = {
  id: 'a0000000-0000-4000-8000-000000000001',
  isDefault: true,
  isComplete: true,
  stateCode: 'ZAC',
  postalCode: '98612',
  label: 'Casa',
  name: 'Ana E2E',
  phone: '4929421780',
  street: 'Av. Barones',
  exteriorNumber: '209',
  interiorNumber: null,
  neighborhood: 'Las Américas',
  municipality: 'Guadalupe',
  references: null,
};

/** The eight codes the authenticator's enrolment shows once (FC 056). */
export const E2E_BACKUP_CODES = [
  '10000001',
  '10000002',
  '10000003',
  '10000004',
  '10000005',
  '10000006',
  '10000007',
  '10000008',
];

/** The password the emulated account has until it is changed (FC 079). */
export const E2E_TYPED = 'Ruta-Nevado7#Sur';

/** The security of the emulated account (FC 079); two pages given the same one share it. */
export interface E2eSecurity {
  password: string;
  /** Ids of the open sessions: two phones of the same person. */
  sessions: string[];
  devices: number[];
  twoFactor: boolean;
  /** True while the eight backup codes shown last still work. */
  codes: boolean;
}

/** The two sessions an emulated account starts with. */
export const E2E_SESSIONS = ['a'.repeat(64), 'b'.repeat(64)] as const;

/**
 * A fresh security state: two sessions, one remembered device and the second factor off.
 *
 * @returns The state.
 */
export function e2eSecurity(): E2eSecurity {
  return {
    password: E2E_TYPED,
    sessions: [...E2E_SESSIONS],
    devices: [7],
    twoFactor: false,
    codes: false,
  };
}

const SECURITY_PATH = /^\/v1\/account\/(password|sessions|devices|2fa)(\/|$)/;

const OPENED = '2026-11-20T18:00:00.000Z';

/** The second factor of the section: its state, its linking, its codes and turning it off. */
function answerSecondFactor(route: Route, path: string, security: E2eSecurity) {
  const request = route.request();
  if (request.method() === 'GET') {
    return json(route, 200, {
      enabled: security.twoFactor,
      mandatory: false,
    });
  }
  const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
  if (path.endsWith('/setup')) {
    return json(route, 200, {
      secret: 'JBSWY3DPEHPK3PXP',
      otpauthUri: 'otpauth://totp/Yekora:ana?secret=JBSWY3DPEHPK3PXP',
    });
  }
  if (path.endsWith('/enable')) {
    if (body.code !== E2E_CODE) {
      return problem(route, 400, 'INVALID_TOTP_CODE');
    }
    security.twoFactor = true;
    security.codes = true;
    security.devices = [];
    return json(route, 200, { backupCodes: E2E_BACKUP_CODES });
  }
  if (body.password !== security.password) {
    return problem(route, 400, 'INVALID_CURRENT_PASSWORD');
  }
  if (path.endsWith('/regenerate')) {
    return json(route, 200, { backupCodes: E2E_BACKUP_CODES });
  }
  const backup = security.codes && body.code === E2E_BACKUP_CODES[0];
  if (body.code !== E2E_CODE && !backup) {
    return problem(route, 400, 'INVALID_2FA_CODE');
  }
  security.twoFactor = false;
  security.codes = false;
  return json(route, 200, { success: true });
}

/** Answers the section «Seguridad» for the session of this page (FC 079). */
function answerSecurity(route: Route, security: E2eSecurity, current: string) {
  const request = route.request();
  const path = new URL(request.url()).pathname;
  const method = request.method();
  const id = path.split('/')[4];
  if (path.startsWith('/v1/account/2fa')) {
    return answerSecondFactor(route, path, security);
  }
  if (path === '/v1/account/password') {
    if (!request.headers()['idempotency-key']) {
      return problem(route, 400, 'IDEMP_KEY_MISSING');
    }
    const body = request.postDataJSON() as Record<string, string>;
    if (body.currentPassword !== security.password) {
      return problem(route, 400, 'INVALID_CURRENT_PASSWORD');
    }
    security.password = body.newPassword;
    security.sessions = [current];
    security.devices = [];
    return json(route, 200, { success: true });
  }
  const sessions = path.startsWith('/v1/account/sessions');
  if (method === 'DELETE') {
    if (sessions) {
      security.sessions = security.sessions.filter(
        (open) => open === current || (id !== undefined && open !== id)
      );
    } else {
      security.devices = security.devices.filter(
        (device) => id !== undefined && String(device) !== id
      );
    }
    return json(route, 200, { success: true });
  }
  const origin = { ip: '192.0.2.10', createdAt: OPENED };
  return json(route, 200, {
    items: sessions
      ? security.sessions.map((open) => ({
          ...origin,
          id: open,
          isCurrent: open === current,
          userAgent:
            open === E2E_SESSIONS[0]
              ? 'Mozilla/5.0 (Windows NT 10.0) Chrome/130 Safari/537'
              : 'Mozilla/5.0 (iPhone) Version/18.0 Safari/605',
        }))
      : security.devices.map((device) => ({
          ...origin,
          id: device,
          userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/131',
          expiresAt: '2026-12-20T18:00:00.000Z',
        })),
  });
}

/** What can keep an emulated account from being cancelled (FC 080). */
export interface E2eStillOpen {
  hasActiveOrders: boolean;
  hasOpenReturns: boolean;
  hasPendingInvoices: boolean;
}

/** The privacy of the emulated account (FC 080). */
interface Privacy {
  consentedAt: string | null;
  marketingOptIn: boolean;
  stillOpen: E2eStillOpen | null;
}

/** The section «Privacidad»: the copy, the consent and the cancellation, which ends the session. */
function answerPrivacy(route: Route, privacy: Privacy, security: E2eSecurity) {
  const request = route.request();
  const path = new URL(request.url()).pathname;
  const { marketingOptIn, consentedAt } = privacy;
  const preferences = { marketingOptIn, consentedAt };
  if (path.endsWith('/export')) {
    return json(route, 200, {
      generatedAt: OPENED,
      profile: { email: 'ana@example.test', fullName: 'Ana E2E' },
      addresses: [],
      preferences,
      fiscal: null,
      orders: [{ orderNumber: E2E_ORDER }],
      returns: [],
      invoices: [],
      crmNotes: [],
      wishlist: [],
      stockAlerts: [],
      reviews: [],
      security: {
        twoFactorEnabled: security.twoFactor,
        openSessions: security.sessions.length,
        rememberedDevices: security.devices.length,
      },
    });
  }
  if (path.endsWith('/preferences')) {
    if (request.method() === 'GET') return json(route, 200, preferences);
    const body = request.postDataJSON() as { marketingOptIn: boolean };
    privacy.marketingOptIn = body.marketingOptIn;
    privacy.consentedAt = OPENED;
    return json(route, 200, {
      success: true,
      marketingOptIn: privacy.marketingOptIn,
      consentedAt: OPENED,
    });
  }
  if (privacy.stillOpen !== null) {
    return json(route, 400, {
      type: 'about:blank',
      title: 'Something of this account is still open',
      status: 400,
      detail: 'PENDING_OPERATIONS_ACTIVE',
      ...privacy.stillOpen,
    });
  }
  const body = request.postDataJSON() as { currentPassword: string };
  if (body.currentPassword !== security.password) {
    return problem(route, 400, 'INVALID_CURRENT_PASSWORD');
  }
  security.sessions = [];
  return json(route, 200, {
    success: true,
    message: 'ACCOUNT_CANCELLED_SUCCESSFULLY',
  });
}

/** One saved card as the API shows it: brand, last four digits and expiry, nothing else (FC 054). */
export interface E2eCard {
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
}

/** A Visa of Ana, for a test to start with. */
export const E2E_VISA: E2eCard = {
  id: 'pm_1E2eVisa000001',
  brand: 'visa',
  last4: '4242',
  expMonth: 3,
  expYear: 2031,
};

/** The card a person types on Stripe's page in the emulated «add a card» (FC 057). */
export const E2E_NEW_CARD: E2eCard = {
  id: 'pm_1E2eMaster0002',
  brand: 'mastercard',
  last4: '5100',
  expMonth: 11,
  expYear: 2032,
};

/** Where the emulated «add a card» sends the browser: Stripe's own host, which a test intercepts. */
export const E2E_CARD_SETUP_PAGE =
  'https://checkout.stripe.com/c/setup/cs_test_e2e';

/** The profile, the book of addresses and the saved cards the interceptor keeps for the buyer. */
interface AccountData {
  fullName: string | null;
  phone: string | null;
  addresses: E2eAddress[];
  cards: E2eCard[];
  next: number;
}

/** The place of the default address, as `GET /v1/account/me` hands it back. */
function deliveryOf(data: AccountData) {
  const chosen = data.addresses.find((address) => address.isDefault);
  return {
    phone: data.phone,
    postalCode: chosen?.postalCode ?? null,
    stateCode: chosen?.stateCode ?? null,
  };
}

/** Keeps exactly one default address: the given one, or the first left. */
function settleDefault(data: AccountData, id: string | null) {
  const chosen =
    data.addresses.find((address) => address.id === id) ?? data.addresses[0];
  for (const address of data.addresses) {
    address.isDefault = address === chosen;
  }
}

/** Answers `/v1/account/profile` and `/v1/account/addresses` from the buyer's own data. */
function answerData(route: Route, data: AccountData) {
  const request = route.request();
  const path = new URL(request.url()).pathname;
  const method = request.method();
  const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
  if (path === '/v1/account/profile') {
    // FC 092 F1b: the change is partial, so a field the request leaves out stays as it was.
    if (body.fullName !== undefined) data.fullName = String(body.fullName);
    if (body.phone !== undefined) data.phone = String(body.phone);
    return json(route, 200, { fullName: data.fullName ?? '' });
  }
  if (method === 'GET') {
    return json(route, 200, { items: data.addresses, max: 5 });
  }
  if (method === 'POST') {
    if (data.addresses.length >= 5) {
      return problem(route, 409, 'ADDRESS_LIMIT_REACHED');
    }
    data.next += 1;
    const created = {
      id: `a0000000-0000-4000-8000-${String(data.next).padStart(12, '0')}`,
      isDefault: false,
      isComplete: true,
      label: null,
      interiorNumber: null,
      references: null,
      ...body,
    } as E2eAddress;
    data.addresses.push(created);
    settleDefault(
      data,
      body.isDefault === true || data.addresses.length === 1
        ? created.id
        : (data.addresses.find((address) => address.isDefault)?.id ?? null)
    );
    return json(route, 201, {
      id: created.id,
      isDefault: created.isDefault,
      isComplete: true,
    });
  }
  const id = path.split('/').pop() as string;
  const found = data.addresses.find((address) => address.id === id);
  if (!found) return problem(route, 404, 'ADDRESS_NOT_FOUND');
  if (method === 'DELETE') {
    data.addresses = data.addresses.filter((address) => address !== found);
    settleDefault(data, null);
    return json(route, 204);
  }
  const { isDefault, ...changes } = body;
  if (Object.keys(changes).length > 0) {
    Object.assign(found, changes, { isComplete: true });
  }
  settleDefault(
    data,
    isDefault === true
      ? id
      : (data.addresses.find((address) => address.isDefault)?.id ?? null)
  );
  return json(route, 200, {
    id,
    isDefault: found.isDefault,
    isComplete: found.isComplete,
  });
}

/**
 * The authenticator's enrolment (FC 056): its secret, and the first code that turns it on, which
 * signs in and shows the backup codes once.
 *
 * @returns The answer, or null when the path is not one of the enrolment's.
 */
function answerEnrolment(
  route: Route,
  path: string,
  body: Record<string, unknown>,
  confirmed: () => void
) {
  if (path === '/v1/auth/totp/enroll') {
    return json(route, 200, {
      secret: 'JBSWY3DPEHPK3PXP',
      otpauthUri: 'otpauth://totp/Yekora:luis?secret=JBSWY3DPEHPK3PXP',
    });
  }
  if (path !== '/v1/auth/totp/confirm') return null;
  if (body.code !== E2E_CODE) return problem(route, 401, 'INVALID_CODE');
  confirmed();
  return json(route, 200, { backupCodes: E2E_BACKUP_CODES });
}

/**
 * Intercepts the account API of a page.
 *
 * @param page - The page under test.
 * @param options - Who is signed in from the start (none by default), who signs in, and the
 *   addresses and phone the buyer starts with (FC 051).
 */
export async function mockAccountApi(
  page: Page,
  options: {
    signedIn?: Persona;
    persona?: Persona;
    addresses?: E2eAddress[];
    /** The cards the buyer has saved at Stripe from the start (FC 054). */
    cards?: E2eCard[];
    phone?: string | null;
    /** How long the signed-in routes take to answer, as a sleeping API does (FC 053). */
    latencyMs?: number;
    /** The account has not turned its authenticator on yet: signing in goes through enrolment (FC 056). */
    enrollment?: boolean;
    /** The order is already delivered, two days ago, so the buyer may ask for a return (FC 073). */
    delivered?: boolean;
    /** Where the order starts: waiting for its payment or in review, PAID by default (FC 086). */
    orderStatus?: 'PENDING_PAYMENT' | 'NEEDS_REVIEW';
    /** The board of returns starts with a request to prepare and one prepared by someone else (FC 073). */
    seedReturns?: boolean;
    /** The security of the account, shared by the pages given the same object (FC 079). */
    security?: E2eSecurity;
    /** The security of the buyer whose second factor the owner recovers from this page (FC 083). */
    customer?: E2eSecurity;
    /** Which of its sessions this page is; closing it elsewhere signs the page out. */
    session?: string;
    /** What keeps the account from being cancelled; nothing by default (FC 080). */
    stillOpen?: E2eStillOpen;
    /** Cash returns the open till still has to pay; none by default (FC 146). */
    pendingCashReturns?: number;
    /** Two stores and a boot of several sizes and colors in both; neither by default (FC 148). */
    families?: boolean;
  } = {}
): Promise<void> {
  let user: Persona | null = options.signedIn ?? null;
  let trusted = false;
  let enrolled = !options.enrollment;
  const data: AccountData = {
    fullName: null,
    phone: options.phone ?? null,
    addresses: structuredClone(options.addresses ?? []),
    cards: structuredClone(options.cards ?? []),
    next: 10,
  };
  const persona = options.persona ?? options.signedIn ?? 'buyer';
  const staffRows = staffAccounts();
  const roleRows = staffRoles();
  const fulfillment = newFulfillment(
    options.delivered ? 'DELIVERED' : null,
    options.orderStatus
  );
  const returns = newReturns(options.seedReturns === true);
  const inventory = newInventory(options.families === true);
  const pricing: Pricing = { coupons: [], answered: new Map() };
  const crm = newCrm();
  const campaigns: Campaigns = { rows: [], answered: new Map() };
  const retention = newRetention();
  const till: Till = {
    opening: null,
    cash: 0,
    pendingReturns: options.pendingCashReturns ?? 0,
  };
  const security = options.security ?? e2eSecurity();
  const session = options.session ?? E2E_SESSIONS[0];
  const customer = options.customer ?? e2eSecurity();
  // The buyer is asked for the authenticator only while it has one.
  const channel = () =>
    persona === 'buyer' && security.twoFactor ? 'authenticator' : 'email';
  // Signing in again after every session ended opens this page's one anew.
  const signIn = () => {
    user = persona;
    if (!security.sessions.includes(session)) security.sessions.push(session);
  };
  const privacy: Privacy = {
    marketingOptIn: false,
    consentedAt: null,
    stillOpen: options.stillOpen ?? null,
  };
  const invoicing: Invoicing = { profile: null, request: null, status: null };
  const engagement: Engagement = {
    wishlist: new Map(),
    'stock-alerts': new Map(),
  };
  const shippingStates = SHIPPING_STATES.map((state) => ({ ...state }));
  const shippingConfig: { free: boolean; threshold: number | null } = {
    free: false,
    threshold: null,
  };
  // FC 099: the public status the counter reads; the store is open in these suites.
  await page.route(
    'https://apiv1.yekora.mx/v1/status',
    withCors((route) =>
      json(route, 200, {
        maintenance: {
          active: false,
          endsAt: null,
          message: { es: '', en: '' },
        },
      })
    )
  );
  await page.route(
    'https://apiv1.yekora.mx/v1/auth/**',
    withCors(async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/v1/auth/bot-challenge') return json(route, 200, BOT);
      const body = route.request().postDataJSON() as Record<string, unknown>;
      if (path === '/v1/auth/login') {
        if (!solved(body.altcha)) {
          return problem(route, 400, 'BOT_CHALLENGE_REQUIRED');
        }
        if (trusted) {
          signIn();
          return json(route, 201, { status: 'signed_in' });
        }
        return json(route, 200, {
          challengeId: CHALLENGE,
          next: 'verify',
          channel: channel(),
        });
      }
      const password = PASSWORD_ROUTES[path];
      if (password) return password(route, body);
      if (path === '/v1/auth/verify') {
        if (body.code !== E2E_CODE) return problem(route, 401, 'INVALID_CODE');
        if (!enrolled) return problem(route, 403, 'TOTP_NOT_ENROLLED');
        signIn();
        trusted = trusted || body.rememberDevice === true;
        return json(route, 200, { status: 'signed_in' });
      }
      const enrolment = answerEnrolment(route, path, body, () => {
        enrolled = true;
        user = persona;
      });
      if (enrolment) return enrolment;
      return problem(route, 404, 'NOT_FOUND');
    })
  );
  await page.route(
    'https://apiv1.yekora.mx/v1/account/**',
    withCors(async (route) => {
      if (options.latencyMs) {
        await new Promise((resolve) => setTimeout(resolve, options.latencyMs));
      }
      if (user !== null && !security.sessions.includes(session)) user = null;
      const path = new URL(route.request().url()).pathname;
      if (user !== null && path.startsWith('/v1/account/privacy/')) {
        return answerPrivacy(route, privacy, security);
      }
      if (user !== null && ENGAGEMENT_PATH.test(path)) {
        return answerEngagement(route, engagement);
      }
      if (user !== null && SECURITY_PATH.test(path)) {
        return answerSecurity(route, security, session);
      }
      return answerAccount(
        route,
        () => user,
        () => (user = null),
        () => (trusted = false),
        data,
        { fulfillment, returns, invoicing }
      );
    })
  );
  await page.route(
    'https://apiv1.yekora.mx/v1/admin/**',
    withCors((route) => {
      const path = new URL(route.request().url()).pathname;
      // The consoles of the owner; anyone else gets 403, as the API does.
      const consoles: [string, () => unknown][] = [
        [
          '/v1/admin/users/recover-2fa',
          () => answerRecovery(route, customer, staffRows),
        ],
        ['/v1/admin/users', () => answerStaff(route, staffRows)],
        [
          '/v1/admin/roles',
          () => answerRoles(route, roleRows, user as Persona),
        ],
        [
          '/v1/admin/shipping',
          () => answerShipping(route, shippingStates, shippingConfig),
        ],
        ['/v1/admin/pos/', () => answerPos(route, till, inventory)],
        ['/v1/admin/invoices/', () => answerInvoicing(route, invoicing)],
        ['/v1/admin/returns', () => answerReturns(route, returns, 'owner')],
        ...(options.families === true
          ? ([
              [
                '/v1/admin/locations/directory',
                () =>
                  json(route, 200, {
                    items: E2E_STORES.map(({ id, code, name }) => ({
                      id,
                      code,
                      name,
                    })),
                  }),
              ],
              [
                '/v1/admin/locations',
                () => json(route, 200, { items: E2E_STORES }),
              ],
              ['/v1/admin/inventory/transfers', () => answerTransfers(route)],
              [
                '/v1/admin/inventory/adjustments/batch',
                () => answerBatch(route, inventory),
              ],
            ] as [string, () => unknown][])
          : []),
        ['/v1/admin/inventory/', () => answerInventory(route, inventory)],
        ['/v1/admin/pricing/', () => answerPricing(route, pricing)],
        ['/v1/admin/crm/', () => answerCrm(route, crm)],
        ['/v1/admin/campaigns', () => answerCampaigns(route, campaigns)],
        ['/v1/admin/retention/', () => answerRetention(route, retention)],
      ];
      const found = consoles.find(([start]) => path.startsWith(start));
      // An administrator reaches the staff and the roles, never the recovery of a factor (FC 089).
      const forAdmin =
        user === 'admin' && ADMIN_CONSOLES.includes(found?.[0] ?? '');
      if (found) {
        return user === 'owner' || forAdmin
          ? (found[1]() as Promise<void>)
          : problem(route, 403, 'PERMISSION_DENIED');
      }
      // FC 068: staff who only read orders may not operate them.
      if (
        /\/(prepare|ship|deliver|resolve-review)$/.test(path) &&
        user !== 'owner'
      ) {
        return problem(route, 403, 'PERMISSION_DENIED');
      }
      return user === 'staff' || user === 'admin' || user === 'owner'
        ? answerOrders(route, fulfillment, returns)
        : problem(route, 403, 'PERMISSION_DENIED');
    })
  );
}

/** The invoicing of the interceptor (FC 077): the saved fiscal data and the one request. */
interface Invoicing {
  profile: Record<string, unknown> | null;
  request: Record<string, unknown> | null;
  status: 'PENDING' | 'COMPLETED' | null;
}

/**
 * Answers the fiscal profile, the invoice request of an order and the queue of the staff, as the
 * API does for the screens.
 */
function answerInvoicing(route: Route, invoicing: Invoicing) {
  const request = route.request();
  const path = new URL(request.url()).pathname;
  const method = request.method();
  if (method !== 'GET' && !request.headers()['idempotency-key']) {
    return problem(route, 400, 'IDEMP_KEY_MISSING');
  }
  if (path === '/v1/account/fiscal-profile') {
    if (method === 'PUT') {
      invoicing.profile = request.postDataJSON() as Record<string, unknown>;
      return json(route, 200, { saved: true });
    }
    return invoicing.profile === null
      ? problem(route, 404, 'FISCAL_PROFILE_NOT_FOUND')
      : json(route, 200, invoicing.profile);
  }
  if (path.endsWith('/invoice-request')) {
    if (method === 'GET') {
      return json(route, 200, { status: invoicing.status, reason: null });
    }
    invoicing.request = request.postDataJSON() as Record<string, unknown>;
    invoicing.status = 'PENDING';
    return json(route, 201, { id: 1, status: 'PENDING' });
  }
  if (path.endsWith('/upload')) {
    invoicing.status = 'COMPLETED';
    return json(route, 200, {
      id: 1,
      status: 'COMPLETED',
      uuid: '6F1C2A3B-4D5E-4F60-8A9B-0C1D2E3F4A5B',
    });
  }
  const asked = invoicing.request;
  const { emailForInvoice, ...data } = asked ?? {};
  const items =
    asked === null
      ? []
      : [
          {
            ...data,
            id: 1,
            orderNumber: E2E_ORDER,
            channel: 'online',
            totalMxnCents: 500000,
            invoicableMxnCents: 500000,
            status: invoicing.status,
            email: emailForInvoice,
            reason: null,
            requestedAt: '2026-11-27T18:00:00.000Z',
          },
        ];
  const wanted = new URL(request.url()).searchParams.get('status');
  const shown = items.filter(
    (item) => wanted === null || item.status === wanted
  );
  // FC 084: the queue goes by cursor; the emulated one always fits in a page.
  return json(route, 200, {
    items: shown,
    nextCursor: null,
    hasMore: false,
    limit: 50,
  });
}

/** The signed-in routes of the buyer. */
function answerAccount(
  route: Route,
  who: () => Persona | null,
  signOut: () => void,
  forget: () => void,
  data: AccountData,
  world: {
    fulfillment: Fulfillment;
    returns: Returns;
    invoicing: Invoicing;
  }
) {
  const user = who();
  if (user === null) return problem(route, 401, 'SESSION_INVALID_OR_EXPIRED');
  const path = new URL(route.request().url()).pathname;
  if (path === '/v1/account/me') {
    return json(route, 200, {
      ...USERS[user],
      fullName: data.fullName ?? (USERS[user] as { fullName: string }).fullName,
      ...deliveryOf(data),
    });
  }
  if (
    path === '/v1/account/profile' ||
    path.startsWith('/v1/account/addresses')
  ) {
    return answerData(route, data);
  }
  if (path.startsWith('/v1/account/payment-methods')) {
    return answerCards(route, data);
  }
  if (path === '/v1/account/logout') {
    signOut();
    return json(route, 204);
  }
  if (path === '/v1/account/forget-device') {
    forget();
    return json(route, 204);
  }
  if (
    path === '/v1/account/fiscal-profile' ||
    path.endsWith('/invoice-request')
  ) {
    return answerInvoicing(route, world.invoicing);
  }
  if (path === '/v1/account/returns') {
    return answerBuyerReturns(route, world.returns);
  }
  if (/^\/v1\/account\/orders\/[^/]+\/returns$/.test(path)) {
    return answerReturnRequest(route, world.fulfillment, world.returns);
  }
  if (/^\/v1\/account\/orders\/[^/]+\/cancel$/.test(path)) {
    return answerExit(route, world.fulfillment, 'cancel');
  }
  return answerOrders(route, world.fulfillment, world.returns);
}

/**
 * Answers `/v1/account/payment-methods`: list (the newest first), open Stripe's page to add one
 * (where the person «types» a new card, so it is already at Stripe when they come back), settle the
 * account to its newest card, and detach one (FC 054, FC 057).
 */
function answerCards(route: Route, data: AccountData) {
  const request = route.request();
  const path = new URL(request.url()).pathname;
  if (request.method() === 'GET') {
    return json(route, 200, {
      items: [...data.cards].reverse(),
      hasCustomer: data.cards.length > 0,
    });
  }
  if (path.endsWith('/setup')) {
    data.cards.push({
      ...E2E_NEW_CARD,
      id: `pm_1E2eAdded${data.cards.length}`,
    });
    return json(route, 201, { redirectUrl: E2E_CARD_SETUP_PAGE });
  }
  if (path.endsWith('/settle')) {
    const newest = data.cards.at(-1);
    if (newest === undefined) return problem(route, 400, 'CARD_ATTACH_FAILED');
    const replaced = data.cards.length > 1;
    data.cards = [newest];
    return json(route, 200, {
      status: replaced ? 'replaced' : 'saved',
      paymentMethod: newest,
    });
  }
  const id = path.split('/').pop();
  const found = data.cards.some((card) => card.id === id);
  if (!found) return problem(route, 404, 'PAYMENT_METHOD_NOT_FOUND');
  data.cards = data.cards.filter((card) => card.id !== id);
  return json(route, 200, { detached: true });
}

/** A list of one order, or that order. */
function answerOrders(
  route: Route,
  parcel: Fulfillment = newFulfillment(),
  returns?: Returns
) {
  const request = route.request();
  const path = new URL(request.url()).pathname;
  if (path.endsWith('/orders')) {
    // FC 105 F2: the search finds the one order by a piece of its number, or nothing.
    const words = new URL(request.url()).searchParams.get('q') ?? '';
    const holds = SUMMARY.orderNumber
      .toLowerCase()
      .includes(words.toLowerCase());
    return json(route, 200, {
      items: holds
        ? [{ ...SUMMARY, status: parcel.status, fulfillment: parcel.step }]
        : [],
      nextCursor: null,
      hasMore: false,
      limit: 20,
    });
  }
  if (path.endsWith('/resolve-review'))
    return answerExit(route, parcel, 'review');
  const step = /\/(prepare|ship|deliver)$/.exec(path)?.[1];
  if (step === undefined) {
    return json(route, 200, {
      ...DETAIL,
      status: parcel.status,
      paidAt: parcel.status === 'PAID' ? DETAIL.paidAt : null,
      lines: DETAIL.lines.map((line) => ({
        ...line,
        returnedQuantity: returns?.asked ?? 0,
      })),
      ...parcel.view(),
    });
  }
  // FC 068: the three steps, in the order the API admits them.
  if (!request.headers()['idempotency-key']) {
    return problem(route, 400, 'IDEMP_KEY_MISSING');
  }
  const admitted: Record<string, (string | null)[]> = {
    prepare: [null],
    ship: [null, 'PREPARING'],
    deliver: ['SHIPPED'],
  };
  if (!admitted[step].includes(parcel.step)) {
    return problem(route, 409, 'ORDER_STATUS_CONFLICT');
  }
  if (step === 'ship') {
    const body = request.postDataJSON() as Record<string, string | undefined>;
    parcel.carrier = body.carrier ?? null;
    parcel.trackingNumber = body.trackingNumber ?? null;
    parcel.trackingUrl = body.trackingUrl ?? null;
    parcel.step = 'SHIPPED';
  } else {
    parcel.step = step === 'prepare' ? 'PREPARING' : 'DELIVERED';
  }
  return json(route, 200, { orderNumber: E2E_ORDER, ...parcel.view() });
}

/**
 * The exits of an order (FC 086), in the order the API admits them: the buyer cancels one that
 * waits for its payment, and an operator settles one in review, as paid or with its refund
 * prepared once for a second operator.
 */
function answerExit(
  route: Route,
  parcel: Fulfillment,
  exit: 'cancel' | 'review'
) {
  const request = route.request();
  if (!request.headers()['idempotency-key']) {
    return problem(route, 400, 'IDEMP_KEY_MISSING');
  }
  const waiting = exit === 'cancel' ? 'PENDING_PAYMENT' : 'NEEDS_REVIEW';
  if (parcel.status !== waiting)
    return problem(route, 409, 'ORDER_STATUS_CONFLICT');
  if (exit === 'cancel') {
    parcel.status = 'CANCELLED';
    return json(route, 200, {
      orderNumber: E2E_ORDER,
      status: 'CANCELLED',
      fulfillment: null,
    });
  }
  if (parcel.refundPrepared) {
    return problem(route, 409, 'REVIEW_REFUND_ALREADY_PREPARED');
  }
  const body = request.postDataJSON() as { resolution?: string };
  if (body.resolution === 'approve_paid') {
    parcel.status = 'PAID';
    return json(route, 200, {
      orderNumber: E2E_ORDER,
      status: 'PAID',
      fulfillment: null,
    });
  }
  parcel.refundPrepared = true;
  return json(route, 200, {
    orderNumber: E2E_ORDER,
    status: 'NEEDS_REVIEW',
    returnId: 9,
    refundMxnCents: SUMMARY.totalMxnCents,
  });
}

/** The fulfillment of the one order of the interceptor, kept while a test runs (FC 068). */
interface Fulfillment {
  /** Where the order stands; PAID unless a test starts it elsewhere (FC 086). */
  status: 'PAID' | 'PENDING_PAYMENT' | 'NEEDS_REVIEW' | 'CANCELLED';
  /** Whether the refund of its review was prepared already (FC 086). */
  refundPrepared: boolean;
  step: 'PREPARING' | 'SHIPPED' | 'DELIVERED' | null;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  /** The fields an order answer carries for the current step. */
  view: () => {
    fulfillment: Fulfillment['step'];
    carrier: string | null;
    trackingNumber: string | null;
    trackingUrl: string | null;
    shippedAt: string | null;
    deliveredAt: string | null;
  };
}

/** A fresh fulfillment: nothing has happened to the order. */
function newFulfillment(
  initial: Fulfillment['step'] = null,
  status: Fulfillment['status'] = 'PAID'
): Fulfillment {
  const parcel: Fulfillment = {
    status,
    refundPrepared: false,
    step: initial,
    carrier: null,
    trackingNumber: null,
    trackingUrl: null,
    view: () => ({
      fulfillment: parcel.step,
      carrier: parcel.carrier,
      trackingNumber: parcel.trackingNumber,
      trackingUrl: parcel.trackingUrl,
      shippedAt:
        parcel.step === 'SHIPPED' || parcel.step === 'DELIVERED'
          ? '2026-11-02T09:00:00.000Z'
          : null,
      // Two days ago, so the window of 30 days is open whenever the suite runs (FC 073).
      deliveredAt:
        parcel.step === 'DELIVERED'
          ? new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
          : null,
    }),
  };
  return parcel;
}

/** The returns of the interceptor, kept while a test runs (FC 073): the board's rows and the units the buyer asked. */
interface Returns {
  rows: ReturnView[];
  /** Who prepared each request, by id: the board refuses the same person confirming it (T2.1). */
  preparedBy: Map<number, Persona | 'other'>;
  /** Units of the one line of the order already asked in any request. */
  asked: number;
}

const RETURN_BASE: ReturnView = {
  id: 1,
  orderNumber: E2E_ORDER,
  status: 'REQUESTED',
  reason: 'DEFECT',
  comment: null,
  items: [{ sku: 'E2E-0001', quantity: 1 }],
  refundMxnCents: null,
  restock: null,
  createdAt: '2026-11-20T16:00:00.000Z',
  preparedAt: null,
  confirmedAt: null,
  counter: false,
};

/**
 * Fresh returns: none, or a request to prepare, one prepared by someone else and the request of a
 * counter sale (FC 105 F3b).
 */
function newReturns(seed: boolean): Returns {
  const returns: Returns = { rows: [], preparedBy: new Map(), asked: 0 };
  if (seed) {
    returns.rows.push(
      { ...RETURN_BASE, id: 1, comment: 'Llegó roto' },
      {
        ...RETURN_BASE,
        id: 2,
        orderNumber: 'YEK-2026-E2E00002',
        reason: 'CHANGED_MIND',
        status: 'PREPARED',
        refundMxnCents: 485000,
        restock: true,
        preparedAt: '2026-11-21T16:00:00.000Z',
      },
      {
        ...RETURN_BASE,
        id: 3,
        orderNumber: 'YEK-2026-E2E00003',
        createdAt: '2026-11-19T16:00:00.000Z',
        counter: true,
        processor: 'LOCAL',
        expectedRefundMethod: 'TERMINAL',
        fullOrderOnly: true,
        orderTotalMxnCents: 485000,
        cancelledCardExceptionAllowed: false,
      }
    );
    returns.preparedBy.set(2, 'other');
  }
  return returns;
}

/** One product of the emulated stock (FC 084). */
interface InventoryProduct {
  productId: number;
  sku: string;
  nameEs: string;
  nameEn: string;
  stock: number;
  reservedStock: number;
  isActive: boolean;
  locationId?: number;
  barcode?: string;
  family?: { id: number; nameEs: string; nameEn: string };
  values?: {
    axisId: number;
    axisEs: string;
    axisEn: string;
    valueId: number;
    valueEs: string;
    valueEn: string;
    position: number;
  }[];
}

/** The stores of the emulation with families (FC 148): the warehouse, which sells online, and a shop. */
const E2E_STORES = [
  {
    id: 1,
    code: 'BODEGA',
    name: 'Bodega',
    isWebFulfillment: true,
    isActive: true,
  },
  {
    id: 2,
    code: 'CENTRO',
    name: 'Centro',
    isWebFulfillment: false,
    isActive: true,
  },
];

/** A boot of two colors in both stores: eight sizes in black, four in red. */
function bootsOfStock(): InventoryProduct[] {
  const made = [
    ...[22, 23, 24, 25, 26, 27, 28, 29].map((size) => ['Negro', size] as const),
    ...[24, 25, 26, 27].map((size) => ['Rojo', size] as const),
  ];
  const value = (
    axisId: number,
    axis: string,
    valueId: number,
    name: string
  ) => ({
    axisId,
    axisEs: axis,
    axisEn: axis,
    valueId,
    valueEs: name,
    valueEn: name,
    position: valueId,
  });
  return E2E_STORES.flatMap(({ id: locationId }) =>
    made.map(([color, size], index) => ({
      productId: 40 + index,
      sku: `BOTA-${color.slice(0, 1)}-${size}`,
      nameEs: `Bota E2E — ${color}, ${size}`,
      nameEn: `E2E boot — ${color}, ${size}`,
      // The sizes at the start run out; the shop never had any.
      stock: locationId === 1 ? index * 2 : 0,
      reservedStock: 0,
      isActive: true,
      locationId,
      barcode: `7501480000${40 + index}`,
      family: { id: 9, nameEs: 'Bota E2E', nameEn: 'E2E boot' },
      values: [
        value(4, 'Color', color === 'Negro' ? 401 : 402, color),
        value(1, 'Talla', 100 + size, String(size)),
      ],
    }))
  );
}

/** One line of the emulated ledger, newest last until it is read. */
interface InventoryMovement {
  id: number;
  createdAt: string;
  productId: number;
  sku: string;
  nameEs: string;
  nameEn: string;
  movementType: string;
  quantityDelta: number;
  stockBefore: number;
  stockAfter: number;
  reason: string | null;
  orderNumber: string | null;
  returnId: number | null;
  transferId: number | null;
}

/** The stock and the ledger the inventory console talks to, and the keys it has already seen. */
interface Inventory {
  products: InventoryProduct[];
  movements: InventoryMovement[];
  answered: Map<string, unknown>;
  /** Rows per page: the few of {@link E2E_INVENTORY_PAGE}, or as many as the API with families. */
  page: number;
}

/** How many rows the emulated lists give at a time, so that the cursor has somewhere to go. */
export const E2E_INVENTORY_PAGE = 3;

/**
 * The inventory of the emulation (FC 084): a backpack with units reserved by a pending order, one
 * product running low and one sold out, with the ledger that explains each of them.
 *
 * @param families - Whether there is also a boot of several sizes and colors, in two stores.
 */
function newInventory(families: boolean): Inventory {
  const product = (
    productId: number,
    sku: string,
    nameEs: string,
    stock: number,
    reservedStock: number
  ): InventoryProduct => ({
    productId,
    sku,
    nameEs,
    nameEn: nameEs,
    stock,
    reservedStock,
    isActive: true,
  });
  const products = [
    product(1, 'E2E-0001', 'Mochila Nevado 28 L', 12, 2),
    product(2, 'E2E-0002', 'Bastones Sierra', 3, 0),
    product(3, 'E2E-0003', 'Gorra Cumbre', 0, 0),
  ];
  const line = (
    id: number,
    productId: number,
    movementType: string,
    quantityDelta: number,
    stockBefore: number,
    over: Partial<InventoryMovement> = {}
  ): InventoryMovement => {
    const owner = products[productId - 1];
    return {
      id,
      createdAt: `2026-11-30T1${id}:00:00.000Z`,
      productId,
      sku: owner.sku,
      nameEs: owner.nameEs,
      nameEn: owner.nameEn,
      movementType,
      quantityDelta,
      stockBefore,
      stockAfter: stockBefore + quantityDelta,
      reason: null,
      orderNumber: null,
      returnId: null,
      transferId: null,
      ...over,
    };
  };
  return {
    products: families
      ? [
          ...bootsOfStock(),
          ...products.map((row) => ({ ...row, locationId: 1 })),
        ]
      : products,
    movements: [
      line(1, 1, 'INITIAL_STOCK', 10, 0),
      line(2, 2, 'INITIAL_STOCK', 3, 0),
      line(3, 3, 'INITIAL_STOCK', 5, 0),
      line(4, 1, 'STOCK_IN', 4, 10, { reason: 'Recepción de proveedor' }),
      line(5, 3, 'SHRINKAGE', -5, 5, { reason: 'Lote dañado en bodega' }),
      line(6, 1, 'ONLINE_SALE', -2, 14, { orderNumber: E2E_ORDER }),
    ],
    answered: new Map(),
    page: families ? 100 : E2E_INVENTORY_PAGE,
  };
}

/** The page of `rows` that a cursor (the offset of its first row, opaque to the page) points to. */
function pageOfRows<Row>(
  rows: Row[],
  cursor: string | null,
  size = E2E_INVENTORY_PAGE
) {
  const start = cursor === null ? 0 : Number(atob(cursor));
  const items = rows.slice(start, start + size);
  const end = start + items.length;
  return {
    items,
    nextCursor: end < rows.length ? btoa(String(end)) : null,
    hasMore: end < rows.length,
    limit: size,
  };
}

/** The products a search finds in a store: by SKU, name or bar code. */
const foundIn = (
  inventory: Inventory,
  search: string | null,
  store: string | null
) =>
  inventory.products.filter(
    (row) =>
      (store === null || row.locationId === Number(store)) &&
      `${row.sku} ${row.nameEs} ${row.barcode}`
        .toLowerCase()
        .includes((search ?? '').toLowerCase())
  );

/** A row of the stock, with the whole of its family in the stores asked for (FC 148). */
function withFamily(
  row: InventoryProduct,
  inventory: Inventory,
  store: string | null
) {
  if (row.family === undefined) return row;
  const whole = foundIn(inventory, null, store).filter(
    ({ family }) => family !== undefined
  );
  const sum = (figure: 'stock' | 'reservedStock') =>
    whole.reduce((total, one) => total + one[figure], 0);
  return {
    ...row,
    familyStock: {
      variants: new Set(whole.map(({ productId }) => productId)).size,
      stock: sum('stock'),
      reservedStock: sum('reservedStock'),
      low: whole.filter((one) => one.stock - one.reservedStock < 5).length,
    },
  };
}

/** Receives the merchandise of a grid (FC 148): every row enters its store. */
function answerBatch(route: Route, inventory: Inventory) {
  const request = route.request();
  if (!request.headers()['idempotency-key']) {
    return problem(route, 400, 'IDEMP_KEY_INVALID');
  }
  const body = request.postDataJSON() as {
    items: { productId: number; quantityDelta: number }[];
    locationId: number;
  };
  const items = body.items.map(({ productId, quantityDelta }) => {
    const row = inventory.products.find(
      (one) => one.productId === productId && one.locationId === body.locationId
    ) as InventoryProduct;
    const stockBefore = row.stock;
    row.stock += quantityDelta;
    return { productId, quantityDelta, stockBefore, stockAfter: row.stock };
  });
  return json(route, 201, { items });
}

/** Answers the transfers between the two stores (FC 148): none yet, and the one asked for. */
function answerTransfers(route: Route) {
  const request = route.request();
  if (request.method() === 'GET') {
    return json(route, 200, pageOfRows([], null));
  }
  const body = request.postDataJSON() as {
    fromLocationId: number;
    toLocationId: number;
    reason: string;
  };
  const nameOf = (id: number) => E2E_STORES.find((one) => one.id === id)?.name;
  return json(route, 201, {
    id: 1,
    fromLocationId: body.fromLocationId,
    fromLocationName: nameOf(body.fromLocationId),
    toLocationId: body.toLocationId,
    toLocationName: nameOf(body.toLocationId),
    status: 'REQUESTED',
    reason: body.reason,
    discrepancyNote: null,
    createdAt: '2027-01-01T18:00:00.000Z',
    dispatchedAt: null,
    receivedAt: null,
    cancelledAt: null,
    dispatchedByYou: false,
    items: [],
  });
}

/**
 * Answers `/v1/admin/inventory/*` (FC 084): the stock and the ledger by cursor, with their filters,
 * and a manual movement that needs its key, keeps the stock above zero and above what pending
 * orders hold, and answers the same key with the same movement.
 */
function answerInventory(route: Route, inventory: Inventory) {
  const request = route.request();
  const url = new URL(request.url());
  if (request.method() === 'GET') {
    const given = url.searchParams;
    const cursor = given.get('cursor');
    if (url.pathname.endsWith('/summary')) {
      const store = given.get('locationId');
      const rows = foundIn(inventory, given.get('q'), store)
        .filter(
          (row) =>
            given.get('lowStockOnly') !== 'true' ||
            row.stock - row.reservedStock < 5
        )
        .map((row) => withFamily(row, inventory, store));
      return json(route, 200, pageOfRows(rows, cursor, inventory.page));
    }
    const rows = inventory.movements
      .filter((row) => !given.get('sku') || row.sku === given.get('sku'))
      .filter(
        (row) =>
          !given.get('movementType') ||
          row.movementType === given.get('movementType')
      )
      .toReversed();
    return json(route, 200, pageOfRows(rows, cursor));
  }
  const key = request.headers()['idempotency-key'];
  if (!key) return problem(route, 400, 'IDEMP_KEY_MISSING');
  const seen = inventory.answered.get(key);
  if (seen !== undefined) return json(route, 201, seen);
  const body = request.postDataJSON() as {
    productId: number;
    movementType: string;
    quantityDelta: number;
    reason: string;
  };
  const owner = inventory.products.find(
    (row) => row.productId === body.productId
  );
  if (owner === undefined) return problem(route, 404, 'INV_PRODUCT_NOT_FOUND');
  if (body.reason.trim().length < 5) {
    return problem(route, 400, 'INV_REASON_INVALID');
  }
  const after = owner.stock + body.quantityDelta;
  if (after < 0) return problem(route, 409, 'INV_STOCK_NEGATIVE_REJECT');
  if (after < owner.reservedStock) {
    return problem(route, 409, 'INV_STOCK_BELOW_RESERVED');
  }
  const movement: InventoryMovement = {
    id: inventory.movements.length + 1,
    createdAt: new Date().toISOString(),
    productId: owner.productId,
    sku: owner.sku,
    nameEs: owner.nameEs,
    nameEn: owner.nameEn,
    movementType: body.movementType,
    quantityDelta: body.quantityDelta,
    stockBefore: owner.stock,
    stockAfter: after,
    reason: body.reason,
    orderNumber: null,
    returnId: null,
    transferId: null,
  };
  owner.stock = after;
  inventory.movements.push(movement);
  const recorded = {
    id: movement.id,
    productId: movement.productId,
    movementType: movement.movementType,
    quantityDelta: movement.quantityDelta,
    stockBefore: movement.stockBefore,
    stockAfter: movement.stockAfter,
  };
  inventory.answered.set(key, recorded);
  return json(route, 201, recorded);
}

/** The coupons of the emulated pricing console (FC 085), and the keys it has already seen. */
interface Pricing {
  coupons: Record<string, unknown>[];
  answered: Map<string, unknown>;
}

/**
 * Answers `/v1/admin/pricing/*` (FC 085): the offers (none) and the coupons by page, and a new
 * coupon once per key, with its code normalized and a code that exists refused, as the API does.
 */
function answerPricing(route: Route, pricing: Pricing) {
  const request = route.request();
  const empty = { nextCursor: null, hasMore: false, limit: 50 };
  if (request.method() === 'GET') {
    const coupons = new URL(request.url()).pathname.endsWith('/coupons');
    return json(route, 200, {
      items: coupons ? pricing.coupons.toReversed() : [],
      ...empty,
    });
  }
  const key = request.headers()['idempotency-key'];
  if (!key) return problem(route, 400, 'IDEMP_KEY_INVALID');
  const seen = pricing.answered.get(key);
  if (seen !== undefined) return json(route, 201, seen);
  const body = request.postDataJSON() as Record<string, unknown> & {
    code: string;
  };
  const code = body.code.trim().toUpperCase();
  if (pricing.coupons.some((coupon) => coupon.code === code)) {
    return problem(route, 409, 'COUPON_CODE_EXISTS');
  }
  const coupon = {
    ...body,
    id: pricing.coupons.length + 1,
    code,
    usedCount: 0,
    isActive: true,
    createdAt: new Date().toISOString(),
    // The store answers the SKU of the product it was given by id (FC 113).
    scopeProductSku: body.scopeProductId ? 'E2E-0001' : null,
  };
  pricing.coupons.push(coupon);
  pricing.answered.set(key, coupon);
  return json(route, 201, coupon);
}

/** A tag of the emulated CRM (FC 087). */
interface CrmTagRow {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  isActive: boolean;
  createdAt: string;
}

/** A customer of the emulated CRM, with its notes and the ids of its tags. */
interface CrmCustomerRow {
  id: string;
  email: string;
  fullName: string;
  marketingOptIn: boolean;
  orderCount: number;
  ltvMxnCents: number;
  tagIds: number[];
  notes: { id: number; body: string; authorName: string; createdAt: string }[];
}

/** The emulated CRM (FC 087): two customers, one tag, and the keys it has already seen. */
interface Crm {
  customers: CrmCustomerRow[];
  tags: CrmTagRow[];
  answered: Map<string, { status: number; body: unknown }>;
}

/** Ana bought twice; Luis never did and accepts no campaign mail. One tag exists. */
function newCrm(): Crm {
  const at = '2026-12-01T18:00:00.000Z';
  return {
    customers: [
      {
        id: 'c0870000-0000-4000-8000-000000000001',
        email: 'ana.cliente@example.test',
        fullName: 'Ana Cliente',
        marketingOptIn: true,
        orderCount: 2,
        ltvMxnCents: 300000,
        tagIds: [],
        notes: [],
      },
      {
        id: 'c0870000-0000-4000-8000-000000000002',
        email: 'luis.cliente@example.test',
        fullName: 'Luis Cliente',
        marketingOptIn: false,
        orderCount: 0,
        ltvMxnCents: 0,
        tagIds: [],
        notes: [],
      },
    ],
    tags: [
      {
        id: 1,
        slug: 'mayoreo',
        name: 'Mayoreo',
        description: null,
        isActive: true,
        createdAt: at,
      },
    ],
    answered: new Map(),
  };
}

/** What the API says a customer is worth, by the cut of FC 087 T0.1. */
function crmMetricsOf(row: CrmCustomerRow) {
  const segments = ['PROSPECT', 'NEW', 'REPEAT'] as const;
  return {
    orderCount: row.orderCount,
    ltvMxnCents: row.ltvMxnCents,
    avgTicketMxnCents:
      row.orderCount === 0 ? 0 : Math.round(row.ltvMxnCents / row.orderCount),
    lastOrderAt: row.orderCount === 0 ? null : '2026-12-02T18:00:00.000Z',
    segment:
      row.orderCount >= 5 ? 'VIP' : segments[Math.min(row.orderCount, 2)],
  };
}

/** The tags a customer carries, as the API answers them. */
const crmTagsOf = (crm: Crm, row: CrmCustomerRow) =>
  crm.tags
    .filter((tag) => row.tagIds.includes(tag.id))
    .map(({ id, slug, name, isActive }) => ({ id, slug, name, isActive }));

/** The 360° card of one customer. */
function crmCardOf(crm: Crm, row: CrmCustomerRow) {
  return {
    id: row.id,
    email: row.email,
    fullName: row.fullName,
    phone: null,
    preferredLocale: 'es-MX',
    createdAt: '2026-12-01T18:00:00.000Z',
    marketingOptIn: row.marketingOptIn,
    metrics: crmMetricsOf(row),
    tags: crmTagsOf(crm, row),
    recentOrders: [],
    notes: {
      items: row.notes.toReversed(),
      nextCursor: null,
      hasMore: false,
      limit: 20,
    },
  };
}

/** The directory, filtered as the API filters it: by the start of the name or e-mail. */
function crmDirectory(crm: Crm, query: URLSearchParams) {
  const search = query.get('search')?.toLowerCase();
  // FC 105 F2: `q` finds a word anywhere in the name or the e-mail; F3b: a plain number is also a
  // count of paid orders or the start of the whole pesos of an LTV (the emulator stops there).
  const words = query.get('q')?.toLowerCase();
  const figure = words !== undefined && /^\d+$/.test(words) ? words : null;
  const shows = (row: Crm['customers'][number]) =>
    `${row.fullName} ${row.email}`.toLowerCase().includes(words ?? '') ||
    (figure !== null &&
      (row.orderCount === Number(figure) ||
        String(Math.floor(row.ltvMxnCents / 100)).startsWith(figure)));
  // FC 105 F3b (T1.5): the ranges the console sends, each end optional.
  const within = (value: number, low: string, high: string) =>
    (query.get(low) === null || value >= Number(query.get(low))) &&
    (query.get(high) === null || value <= Number(query.get(high)));
  const tag = crm.tags.find((row) => row.slug === query.get('tagSlug'));
  const optIn = query.get('marketingOptIn');
  return crm.customers
    .filter(
      (row) =>
        (search === undefined ||
          row.email.startsWith(search) ||
          row.fullName.toLowerCase().startsWith(search)) &&
        (words === undefined || shows(row)) &&
        within(row.orderCount, 'minOrders', 'maxOrders') &&
        within(row.ltvMxnCents, 'minLtvMxnCents', 'maxLtvMxnCents') &&
        (query.get('tagSlug') === null ||
          (tag !== undefined && row.tagIds.includes(tag.id))) &&
        (optIn === null || String(row.marketingOptIn) === optIn)
    )
    .map((row) => ({
      id: row.id,
      email: row.email,
      fullName: row.fullName,
      createdAt: '2026-12-01T18:00:00.000Z',
      marketingOptIn: row.marketingOptIn,
      metrics: crmMetricsOf(row),
      tags: crmTagsOf(crm, row),
    }));
}

/** Runs one write of the CRM: what it answers, kept by its key so a repeat answers the same. */
function crmWrite(crm: Crm, path: string, request: Request) {
  const tagPath = /^\/v1\/admin\/crm\/tags(?:\/(\d+))?$/.exec(path);
  if (tagPath) {
    const body = request.postDataJSON() as Partial<CrmTagRow>;
    if (tagPath[1] === undefined) {
      if (crm.tags.some((tag) => tag.slug === body.slug)) {
        return { status: 409, body: 'CRM_TAG_SLUG_EXISTS' };
      }
      const tag: CrmTagRow = {
        id: crm.tags.length + 1,
        slug: String(body.slug),
        name: String(body.name),
        description: body.description ?? null,
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      crm.tags.push(tag);
      return { status: 201, body: tag };
    }
    const tag = crm.tags.find((row) => row.id === Number(tagPath[1]));
    if (tag === undefined) return { status: 404, body: 'CRM_TAG_NOT_FOUND' };
    Object.assign(tag, body);
    return { status: 200, body: tag };
  }
  const [, id, what, tagId] =
    /^\/v1\/admin\/crm\/customers\/([^/]+)\/(notes|tags)(?:\/(\d+)\/remove)?$/.exec(
      path
    ) ?? [];
  const row = crm.customers.find((customer) => customer.id === id);
  if (row === undefined) return { status: 404, body: 'CUSTOMER_NOT_FOUND' };
  if (what === 'notes') {
    const note = {
      id: row.notes.length + 1,
      body: String((request.postDataJSON() as { body: string }).body),
      authorName: 'Dueña E2E',
      createdAt: new Date().toISOString(),
    };
    row.notes.push(note);
    return { status: 201, body: note };
  }
  if (tagId !== undefined) {
    if (!row.tagIds.includes(Number(tagId))) {
      return { status: 404, body: 'CUSTOMER_TAG_LINK_NOT_FOUND' };
    }
    row.tagIds = row.tagIds.filter((held) => held !== Number(tagId));
    return { status: 200, body: { customerId: id, tags: crmTagsOf(crm, row) } };
  }
  const wanted = (request.postDataJSON() as { tagId: number }).tagId;
  const tag = crm.tags.find((held) => held.id === wanted && held.isActive);
  if (tag === undefined) return { status: 404, body: 'CRM_TAG_NOT_FOUND' };
  if (row.tagIds.includes(wanted)) {
    return { status: 409, body: 'CRM_TAG_ALREADY_ASSIGNED' };
  }
  row.tagIds.push(wanted);
  return { status: 201, body: { customerId: id, tags: crmTagsOf(crm, row) } };
}

/**
 * Answers `/v1/admin/crm/*` (FC 087): the directory and its filters, the card, the tags, and
 * each write once per key, a tag taken off with a POST (804_AN) and the erasing of a tag or a note
 * refused with a 405, as the API does.
 */
function answerCrm(route: Route, crm: Crm) {
  const request = route.request();
  const url = new URL(request.url());
  const path = url.pathname;
  const page = (items: unknown[]) =>
    json(route, 200, { items, nextCursor: null, hasMore: false, limit: 50 });
  if (request.method() === 'DELETE') {
    return problem(route, 405, 'CRM_DELETE_FORBIDDEN');
  }
  if (request.method() === 'GET') {
    if (path === '/v1/admin/crm/tags') {
      const activeOnly = url.searchParams.get('activeOnly') === 'true';
      return page(
        crm.tags
          .filter((tag) => !activeOnly || tag.isActive)
          .toSorted((a, b) => a.name.localeCompare(b.name))
      );
    }
    if (path === '/v1/admin/crm/customers') {
      return page(crmDirectory(crm, url.searchParams));
    }
    const row = crm.customers.find((customer) =>
      path.endsWith(`/${customer.id}`)
    );
    return row === undefined
      ? problem(route, 404, 'CUSTOMER_NOT_FOUND')
      : json(route, 200, crmCardOf(crm, row));
  }
  const key = request.headers()['idempotency-key'];
  if (!key) return problem(route, 400, 'IDEMP_KEY_INVALID');
  const answer = crm.answered.get(key) ?? crmWrite(crm, path, request);
  if (typeof answer.body === 'string') {
    return problem(route, answer.status, answer.body);
  }
  crm.answered.set(key, answer);
  return json(route, answer.status, answer.body);
}

/** The emulated campaigns (FC 088): what was drafted, and the keys already answered. */
interface Campaigns {
  rows: Record<string, unknown>[];
  answered: Map<string, { status: number; body: unknown }>;
}

/** The customers the emulated audience reaches: Ana is the one who accepts campaign mail. */
const CAMPAIGN_AUDIENCE = 1;

/** A draft, launched or cancelled, as the console asks it of the emulated API. */
function campaignWrite(
  campaigns: Campaigns,
  path: string,
  request: Request
): { status: number; body: unknown } {
  if (path === '/v1/admin/campaigns') {
    const row = {
      ctaLabelEs: null,
      ctaLabelEn: null,
      ctaUrl: null,
      targetTagId: null,
      targetSegment: null,
      ...(request.postDataJSON() as Record<string, unknown>),
      id: campaigns.rows.length + 1,
      status: 'DRAFT',
      recipientCount: 0,
      sentCount: 0,
      failedCount: 0,
      skippedOptOutCount: 0,
      createdAt: new Date().toISOString(),
      launchedAt: null,
    };
    campaigns.rows.unshift(row);
    return { status: 201, body: row };
  }
  const [, id, action] =
    /^\/v1\/admin\/campaigns\/(\d+)\/(launch|cancel)$/.exec(path) ?? [];
  const row = campaigns.rows.find((entry) => entry.id === Number(id));
  if (row === undefined) return { status: 404, body: 'CAMPAIGN_NOT_FOUND' };
  const allowed =
    action === 'launch'
      ? row.status === 'DRAFT'
      : row.status === 'DRAFT' || row.status === 'QUEUED';
  if (!allowed) return { status: 409, body: 'CAMPAIGN_STATUS_CONFLICT' };
  Object.assign(
    row,
    action === 'launch'
      ? {
          status: 'QUEUED',
          recipientCount: CAMPAIGN_AUDIENCE,
          launchedAt: new Date().toISOString(),
        }
      : { status: 'CANCELLED' }
  );
  return { status: 200, body: row };
}

/**
 * Answers `/v1/admin/campaigns` (FC 088): the list, the health of the domain (ready, with a DMARC
 * that only monitors), the audience estimate, and the writes with their Idempotency-Key. A DELETE
 * is refused as the API refuses it.
 */
function answerCampaigns(route: Route, campaigns: Campaigns) {
  const request = route.request();
  const path = new URL(request.url()).pathname;
  if (request.method() === 'DELETE') {
    return problem(route, 405, 'CAMPAIGN_DELETE_FORBIDDEN');
  }
  if (path === '/v1/admin/campaigns/deliverability') {
    return json(route, 200, {
      domain: 'yekora.mx',
      ready: true,
      spf: { status: 'ok' },
      dkim: {
        status: 'ok',
        selectors: ['hostingermail-a', 'hostingermail-b', 'hostingermail-c'],
      },
      dmarc: { status: 'ok', policy: 'none' },
    });
  }
  if (path === '/v1/admin/campaigns/audience-preview') {
    return json(route, 200, { eligibleCount: CAMPAIGN_AUDIENCE });
  }
  if (request.method() === 'GET') {
    return json(route, 200, {
      items: campaigns.rows,
      nextCursor: null,
      hasMore: false,
      limit: 50,
    });
  }
  const key = request.headers()['idempotency-key'];
  if (!key) return problem(route, 400, 'IDEMP_KEY_INVALID');
  const answer =
    campaigns.answered.get(key) ?? campaignWrite(campaigns, path, request);
  if (typeof answer.body === 'string') {
    return problem(route, answer.status, answer.body);
  }
  campaigns.answered.set(key, answer);
  return json(route, answer.status, answer.body);
}

/** The emulated retention (FC 095): the orders past their term, and which of them are held. */
interface Retention {
  due: string[];
  held: Set<string>;
}

/** Two orders of 2015 have finished their term; none is held. */
function newRetention(): Retention {
  return {
    due: ['YEK-2015-E2E00001', 'YEK-2015-E2E00002'],
    held: new Set(),
  };
}

/**
 * Answers `/v1/admin/retention/*` (FC 095): the preview of what may be erased, the legal hold of
 * an order (a reason to set it, an unknown order refused) and the purge, which the API refuses
 * without the owner's confirmation of the backup.
 */
function answerRetention(route: Route, retention: Retention) {
  const request = route.request();
  const path = new URL(request.url()).pathname;
  const eligible = () =>
    retention.due.filter((number) => !retention.held.has(number));
  if (path === '/v1/admin/retention/preview') {
    const numbers = eligible();
    return json(route, 200, {
      cutoff: '2026-01-01T06:00:00.000Z',
      count: numbers.length,
      oldest: numbers.length > 0 ? '2015-03-01T12:00:00.000Z' : null,
      newest: numbers.length > 0 ? '2015-04-01T12:00:00.000Z' : null,
      orderNumbers: numbers,
    });
  }
  if (!request.headers()['idempotency-key']) {
    return problem(route, 400, 'IDEMP_KEY_INVALID');
  }
  const body = request.postDataJSON() as Record<string, unknown>;
  if (path === '/v1/admin/retention/purge') {
    if (body.confirmBackupTaken !== true) {
      return problem(route, 400, 'RETENTION_BACKUP_NOT_CONFIRMED');
    }
    const purged = eligible().length;
    retention.due = retention.due.filter((number) =>
      retention.held.has(number)
    );
    return json(route, 200, { purged });
  }
  const [, number = ''] =
    /^\/v1\/admin\/retention\/orders\/([^/]+)\/legal-hold$/.exec(path) ?? [];
  if (!retention.due.includes(number)) {
    return problem(route, 404, 'ORDER_NOT_FOUND');
  }
  if (body.hold === true && !body.reason) {
    return problem(route, 400, 'LEGAL_HOLD_REASON_REQUIRED');
  }
  if (body.hold === true) retention.held.add(number);
  else retention.held.delete(number);
  return json(route, 200, { orderNumber: number, legalHold: body.hold });
}

/**
 * The board's page (FC 073): one stage or all. FC 105 F2: `q` finds a word in the number, the
 * comment or a SKU (the emulator stops there). A first search that finds nothing stands for the
 * API reaching its cap (T1.4): it answers `truncated` with a cursor, and going on from it finds
 * nothing more.
 */
function answerReturnBoard(route: Route, returns: Returns) {
  const query = new URL(route.request().url()).searchParams;
  const status = query.get('status');
  const channel = query.get('channel');
  const words = query.get('q')?.toLowerCase();
  const holds = (row: ReturnView) =>
    words === undefined ||
    [
      row.orderNumber,
      row.comment ?? '',
      row.counter ? 'Mostrador' : 'Tienda en línea',
      ...row.items.map((item) => item.sku),
    ]
      .join(' ')
      .toLowerCase()
      .includes(words);
  const items = returns.rows.filter(
    (row) =>
      (status === null || row.status === status) &&
      (channel === null || (channel === 'pos') === row.counter) &&
      holds(row)
  );
  const capped =
    words !== undefined && items.length === 0 && !query.has('cursor');
  return json(route, 200, {
    items,
    nextCursor: capped ? 'scan-more' : null,
    hasMore: capped,
    limit: 50,
    ...(words === undefined ? {} : { truncated: capped }),
  });
}

/**
 * Answers the board `/v1/admin/returns` (FC 073): the list, the preparation and the confirmation
 * in the stages the API admits them, and the refusal of the same person confirming what they
 * prepared (T2.1).
 */
function answerReturns(route: Route, returns: Returns, who: Persona) {
  const request = route.request();
  const path = new URL(request.url()).pathname;
  if (request.method() === 'GET') return answerReturnBoard(route, returns);
  const step = /\/returns\/(\d+)\/(prepare|confirm)$/.exec(path);
  const row = returns.rows.find((entry) => entry.id === Number(step?.[1]));
  if (step === null || row === undefined) {
    return problem(route, 404, 'RETURN_NOT_FOUND');
  }
  if (step[2] === 'prepare') {
    if (!request.headers()['idempotency-key']) {
      return problem(route, 400, 'IDEMP_KEY_MISSING');
    }
    if (row.status !== 'REQUESTED') {
      return problem(route, 409, 'RETURN_STATUS_CONFLICT');
    }
    const body = request.postDataJSON() as {
      refundMxnCents: number;
      restock: boolean;
    };
    if (body.refundMxnCents > DETAIL.totalMxnCents) {
      return problem(route, 409, 'INVALID_REFUND_AMOUNT_REJECT');
    }
    Object.assign(row, {
      status: 'PREPARED',
      refundMxnCents: body.refundMxnCents,
      restock: body.restock,
      preparedAt: new Date().toISOString(),
    });
    returns.preparedBy.set(row.id, who);
    return json(route, 200, row);
  }
  if (row.status === 'REFUNDED') return json(route, 200, row);
  if (row.status === 'REQUESTED') {
    return problem(route, 409, 'RETURN_NOT_PREPARED_REJECT');
  }
  if (returns.preparedBy.get(row.id) === who) {
    return problem(route, 403, 'DUAL_CONTROL_VIOLATION_REJECT');
  }
  Object.assign(row, {
    status: 'REFUNDED',
    confirmedAt: new Date().toISOString(),
  });
  return json(route, 200, row);
}

/**
 * Answers the buyer's `POST /v1/account/orders/:order_number/returns` (FC 073): a key is
 * required, the order must be delivered and the units cannot pass what is left to return.
 */
function answerReturnRequest(
  route: Route,
  parcel: Fulfillment,
  returns: Returns
) {
  const request = route.request();
  if (!request.headers()['idempotency-key']) {
    return problem(route, 400, 'IDEMP_KEY_MISSING');
  }
  if (parcel.step !== 'DELIVERED') {
    return problem(route, 409, 'ORDER_NOT_DELIVERED_REJECT');
  }
  const body = request.postDataJSON() as {
    items: { sku: string; quantity: number }[];
    reason: ReturnView['reason'];
    comment?: string;
  };
  const units = body.items.reduce((sum, line) => sum + line.quantity, 0);
  if (units + returns.asked > DETAIL.lines[0].quantity) {
    return problem(route, 400, 'INVALID_QUANTITY_REJECT');
  }
  returns.asked += units;
  const row: ReturnView = {
    ...RETURN_BASE,
    id: returns.rows.length + 1,
    status: 'REQUESTED',
    reason: body.reason,
    comment: body.comment ?? null,
    items: body.items,
    createdAt: new Date().toISOString(),
  };
  returns.rows.push(row);
  return json(route, 201, row);
}

/**
 * Answers the buyer's `GET /v1/account/returns` (FC 134) as the API does: nine fields, newest first,
 * and the amount only once the refund was confirmed.
 */
function answerBuyerReturns(route: Route, returns: Returns) {
  return json(route, 200, {
    items: [...returns.rows].reverse().map((row) => ({
      id: row.id,
      orderNumber: row.orderNumber,
      status: row.status,
      reason: row.reason,
      comment: row.comment,
      items: row.items,
      refundMxnCents: row.status.startsWith('REFUND')
        ? row.refundMxnCents
        : null,
      createdAt: row.createdAt,
      confirmedAt: row.confirmedAt,
    })),
    nextCursor: null,
    hasMore: false,
    limit: 20,
  });
}

/** The till of the interceptor (FC 076): the open shift, if any, and the cash of its drawer. */
interface Till {
  opening: number | null;
  cash: number;
  /** Cash returns still to be paid (FC 146). */
  pendingReturns: number;
}

const COUNTER_PRODUCT = {
  sku: 'E2E-0001',
  nameEs: 'Mochila E2E',
  nameEn: 'E2E backpack',
  priceMxnCents: 116000,
  available: 3,
};

/** Answers `/v1/admin/pos/*`: the till and a cash sale, as the API does for the screen. */
function answerPos(route: Route, till: Till, inventory: Inventory) {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace('/v1/admin/pos/', '');
  if (path === 'products') {
    const asked = new URL(request.url()).searchParams;
    const boots = foundIn(inventory, asked.get('q'), '1').filter(
      ({ family }) => family !== undefined
    );
    return json(route, 200, {
      items: [
        ...boots.map(({ sku, nameEs, nameEn, stock, barcode, ...row }) => ({
          sku,
          nameEs,
          nameEn,
          priceMxnCents: 250_000,
          available: stock,
          allowsReturn: true,
          barcode,
          family: row.family,
          values: row.values,
        })),
        COUNTER_PRODUCT,
      ],
    });
  }
  if (path.endsWith('/receipt')) {
    return json(route, 200, {
      orderNumber: E2E_ORDER,
      widthMm: 80,
      lines: ['YEKORA', 'TOTAL $1160.00', 'No es comprobante fiscal'],
    });
  }
  const shift = {
    id: 1,
    cashierUserId: OWNER_ID,
    openedAt: '2026-11-27T16:00:00.000Z',
    openingCashMxnCents: till.opening ?? 0,
  };
  if (path === 'shifts/current') {
    return json(route, 200, {
      shift: till.opening === null ? null : shift,
      pendingCashReturnsCount: till.opening === null ? 0 : till.pendingReturns,
    });
  }
  if (!request.headers()['idempotency-key']) {
    return problem(route, 400, 'IDEMP_KEY_MISSING');
  }
  const body = request.postDataJSON() as Record<string, never>;
  if (path === 'shifts/open') {
    till.opening = Number(body.openingCashMxnCents);
    till.cash = till.opening;
    return json(route, 201, { ...shift, openingCashMxnCents: till.opening });
  }
  if (path === 'checkout') {
    const payment = body.payment as {
      method: string;
      tenderedMxnCents: number;
    };
    if (payment.tenderedMxnCents < COUNTER_PRODUCT.priceMxnCents) {
      return problem(route, 400, 'INSUFFICIENT_TENDERED_REJECT');
    }
    till.cash += COUNTER_PRODUCT.priceMxnCents;
    return json(route, 201, {
      orderNumber: E2E_ORDER,
      method: payment.method,
      totalMxnCents: COUNTER_PRODUCT.priceMxnCents,
      changeMxnCents: payment.tenderedMxnCents - COUNTER_PRODUCT.priceMxnCents,
    });
  }
  const counted = Number(body.countedCashMxnCents);
  if (counted !== till.cash && String(body.notes ?? '').length < 10) {
    return problem(route, 400, 'MISSING_DIFF_JUSTIFICATION_REJECT');
  }
  till.opening = null;
  return json(route, 200, {
    id: 1,
    expectedCashMxnCents: till.cash,
    countedCashMxnCents: counted,
    differenceMxnCents: counted - till.cash,
  });
}

/** An upload the page sent to the catalog backoffice, as the browser decoded it. */
export interface Upload {
  /** The Content-Type of the request: what the Canvas encoded. */
  type: string;
  /** Size of the encoded image in pixels. */
  width: number;
  height: number;
}

/** The one product of the interceptor's catalog. */
const CATALOG_PRODUCT = {
  id: 7,
  sku: 'E2E-TRAIL',
  slug: 'e2e-tenis-trail',
  nameEs: 'Tenis trail E2E',
  nameEn: 'Trail shoes E2E',
  descriptionEs: '',
  descriptionEn: '',
  priceMxnCents: 485000,
  stock: 10,
  reservedStock: 0,
  discipline: 'trail-running',
  disciplines: ['trail-running'],
  brandId: null,
  shippingClass: 'estandar',
  weightGrams: 800,
  lengthMm: 300,
  widthMm: 200,
  heightMm: 120,
  allowsReturn: true,
  isActive: true,
  isTest: true,
  facetValueIds: [] as number[],
  gallery: [] as object[],
};

/** A property of the emulated catalog (FC 147), with what its case says of it. */
const e2eGroup = (
  id: number,
  nameEs: string,
  values: object[],
  more: object
) => ({
  id,
  code: `g-${id}`,
  nameEs,
  nameEn: nameEs,
  isRequired: false,
  isOrdered: false,
  isFilterable: true,
  showOnLanding: false,
  isActive: true,
  sortOrder: id,
  role: 'descriptive',
  requiresDocument: false,
  undocumentedProductCount: 0,
  values,
  ...more,
});

/** A value of one of those properties. */
const e2eValue = (id: number, words: string) => ({
  id,
  code: `v-${id}`,
  valueEs: words,
  valueEn: words,
  sortOrder: id,
  isActive: true,
});

/**
 * The properties and the types of the emulated catalog (FC 147): a size, a certificate that needs
 * its document, a material, and the type that asks for the first two.
 */
const typedCatalog = () => ({
  groups: [
    e2eGroup(1, 'Talla de calzado', [e2eValue(11, '26'), e2eValue(12, '27')], {
      role: 'variant_axis',
    }),
    e2eGroup(2, 'Norma', [e2eValue(21, 'UIAA 105')], {
      requiresDocument: true,
    }),
    e2eGroup(3, 'Material', [e2eValue(31, 'Nailon')], {
      undocumentedProductCount: 2,
    }),
  ],
  types: [
    {
      id: 1,
      slug: 'calzado',
      nameEs: 'Calzado',
      nameEn: 'Footwear',
      sortOrder: 0,
      isActive: true,
      facetGroups: [
        { groupId: 1, isRequired: true, sortOrder: 0 },
        { groupId: 2, isRequired: false, sortOrder: 1 },
      ],
    },
  ] as object[],
});

/** Answers the brands, the properties and the types, and keeps the ones the panel adds; null when not theirs. */
function answerTypes(
  route: Route,
  path: string,
  { groups, types }: ReturnType<typeof typedCatalog>
): Promise<void> | null {
  const request = route.request();
  // No brands: the product form offers none.
  if (path.endsWith('/catalog/brands')) return json(route, 200, []);
  if (path.endsWith('/catalog/facets')) return json(route, 200, groups);
  if (path.endsWith('/catalog/product-types')) {
    if (request.method() === 'GET') return json(route, 200, types);
    const type = {
      ...request.postDataJSON(),
      id: types.length + 1,
      isActive: true,
    };
    types.push(type);
    return json(route, 201, type);
  }
  const [, id] = /\/facet-groups\/(\d+)\/values$/.exec(path) ?? [];
  if (id === undefined) return null;
  const value = { ...request.postDataJSON(), id: 100, isActive: true };
  groups.find((group) => group.id === Number(id))?.values.push(value);
  return json(route, 201, value);
}

/** What both the variants of a family and a loose product measure and weigh in the emulation. */
const E2E_FIGURES = {
  priceMxnCents: 320000,
  weightGrams: 900,
  lengthMm: 320,
  widthMm: 220,
  heightMm: 130,
  barcode: null,
};

/** A photo already stored. */
const e2ePhoto = (letter: string) => ({
  sha256: letter.repeat(64),
  altEs: null,
  altEn: null,
  sortOrder: 0,
  isPrimary: true,
});

/** The emulated catalog with sizes and colors (FC 148 F3): one family, and two loose products. */
function familyCatalog() {
  const properties = typedCatalog();
  properties.groups.push(
    e2eGroup(4, 'Color', [e2eValue(41, 'Negro'), e2eValue(42, 'Rojo')], {
      code: 'color',
      role: 'variant_axis',
    })
  );
  (properties.types[0] as { facetGroups: object[] }).facetGroups.push({
    groupId: 4,
    isRequired: false,
    sortOrder: 2,
  });
  const loose = ([41, 42] as const).map((color, index) => ({
    ...CATALOG_PRODUCT,
    ...E2E_FIGURES,
    id: 70 + index,
    sku: ['E2E-CASCO-N', 'E2E-CASCO-R'][index],
    slug: ['e2e-casco-negro', 'e2e-casco-rojo'][index],
    nameEs: ['Casco negro E2E', 'Casco rojo E2E'][index],
    nameEn: ['Black helmet E2E', 'Red helmet E2E'][index],
    productTypeId: 1,
    facetValueIds: [11, color],
    gallery: [e2ePhoto(['c', 'd'][index])],
  }));
  const family = {
    id: 1,
    slug: 'e2e-bota',
    productTypeId: 1,
    axes: [
      { groupId: 1, isVisual: false },
      { groupId: 4, isVisual: true },
    ],
    nameEs: 'Bota E2E',
    nameEn: 'Boot E2E',
    descriptionEs: '',
    descriptionEn: '',
    discipline: 'montana',
    disciplines: ['montana'],
    featuredDiscipline: null,
    featuredUntil: null,
    brandId: null,
    shippingClass: 'estandar',
    allowsReturn: true,
    isActive: true,
    facetValueIds: [] as number[],
    facetEvidences: [],
    galleries: [{ valueId: 41, images: [e2ePhoto('a')] }] as object[],
    variants: [11, 12].map((size, index) => ({
      ...E2E_FIGURES,
      id: 80 + index,
      sku: `E2E-BOTA-${26 + index}`,
      slug: `e2e-bota-${26 + index}`,
      nameEs: `Bota E2E — ${26 + index}, Negro`,
      nameEn: `Boot E2E — ${26 + index}, Negro`,
      axisValueIds: [size, 41],
      stock: 4,
      reservedStock: index,
      isActive: true,
    })) as object[],
  };
  return { properties, loose, families: [family] };
}

/** The galleries of a request as the API answers them: in order, the first one the main. */
const storedGalleries = (
  galleries: { valueId: number | null; images: object[] }[]
) =>
  galleries.map(({ valueId, images }) => ({
    valueId,
    images: images.map((image, sortOrder) => ({
      altEs: null,
      altEn: null,
      ...image,
      sortOrder,
      isPrimary: sortOrder === 0,
    })),
  }));

/** One page that holds everything there is. */
const wholePage = (items: readonly object[]) => ({
  items,
  nextCursor: null,
  hasMore: false,
  limit: 50,
});

/**
 * Answers the families (FC 148 F3) and keeps what is created, joined, edited and retired; null when
 * the request is not theirs. Retiring one with units asks to accept exactly those, as the API does.
 */
function answerFamilies(
  route: Route,
  path: string,
  catalog: ReturnType<typeof familyCatalog>
): Promise<void> | null {
  if (!path.includes('/catalog/families')) return null;
  const { families } = catalog;
  const method = route.request().method();
  if (method === 'GET') return json(route, 200, wholePage(families));
  const body = route.request().postDataJSON();
  const added = (family: object, variants: object[], galleries: object[]) => {
    const created = {
      ...families[0],
      descriptionEs: '',
      descriptionEn: '',
      facetValueIds: [],
      ...family,
      id: families.length + 1,
      isActive: true,
      galleries,
      variants: variants.map((variant, index) => ({
        nameEs: 'Combinación E2E',
        nameEn: 'E2E variant',
        ...variant,
        id: 90 + index,
        reservedStock: 0,
        isActive: true,
      })),
    };
    families.push(created as (typeof families)[number]);
    return created;
  };
  if (path.endsWith('/families/merge')) {
    const joined = catalog.loose.filter(({ id }) =>
      body.productIds.includes(id)
    );
    catalog.loose = catalog.loose.filter((one) => !joined.includes(one));
    const family = added(
      body.family,
      joined.map((one) => ({ ...one, axisValueIds: one.facetValueIds })),
      storedGalleries(body.galleries)
    );
    return json(route, 200, { ...family, redirects: [] });
  }
  if (method === 'POST')
    return json(
      route,
      201,
      added(body, body.variants, storedGalleries(body.galleries))
    );
  const family = families.find(({ id }) => path.endsWith(`/${id}`));
  if (!family) return problem(route, 404, 'CAT_NOT_FOUND');
  const counts = { reservedUnits: 1, stockUnits: 8, inTransitUnits: 2 };
  const { confirmRetire, ...patch } = body;
  if (
    patch.isActive === false &&
    JSON.stringify(confirmRetire) !== JSON.stringify(counts)
  )
    return json(route, 409, {
      type: 'about:blank',
      title: 'Conflict',
      status: 409,
      detail: 'CAT_VARIANT_RETIRE_CONFIRM_REQUIRED',
      ...counts,
    });
  delete patch.galleries;
  Object.assign(family, patch);
  return json(route, 200, family);
}

/** The publication of the emulated catalog: how many saves wait, and when one started. */
interface E2ePublication {
  pending: number;
  startedAt: string | null;
}

/** The state of the publication with nothing under way: clean, or with changes waiting. */
const publishStateOf = (pending: number) => (pending > 0 ? 'pending' : 'clean');

/** Answers the state of the publication, or starts one (FC 116). */
function answerPublication(
  route: Route,
  path: string,
  publication: E2ePublication
): Promise<void> {
  if (path.endsWith('/catalog/publish')) {
    publication.startedAt = new Date().toISOString();
    publication.pending = 0;
    return json(route, 202, {
      code: 'CAT_PUBLISH_REQUESTED',
      workflow: 'deploy.yml',
      ref: 'main',
      requestedAt: publication.startedAt,
    });
  }
  const { pending, startedAt } = publication;
  return json(route, 200, {
    state: startedAt === null ? publishStateOf(pending) : 'publishing',
    pendingCount: pending,
    oldestPendingAt: pending > 0 ? new Date().toISOString() : null,
    staleReminder: false,
    lastPublishedAt: '2026-12-20T10:00:00.000Z',
    activeStartedAt: startedAt,
    lastFailureAt: null,
    failureReason: null,
    postPublishWarning: false,
  });
}

/** Answers the links of a supplier and the uploads; null when the request is not one of them. */
function answerMedia(route: Route, path: string): Promise<void> | null {
  const request = route.request();
  // FC 115: a link of «prohibido» is refused, a product page offers two photos, and anything
  // else is a direct link. The photo is a real one, so the browser can open it.
  if (path.endsWith('/media/supplier-photos')) {
    const { url } = request.postDataJSON() as { url: string };
    if (url.includes('prohibido'))
      return problem(route, 403, 'MEDIA_SUPPLIER_HOST_FORBIDDEN');
    const names = url.includes('/products/') ? ['1', '2'] : [''];
    return json(route, 200, {
      photos: names.map((name) => ({ url: `${url}${name}`, alt: null })),
    });
  }
  if (path.endsWith('/media/fetch-supplier'))
    return route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: CORS,
      body: solidPng(900, 600),
    });
  if (path.endsWith('/catalog/media')) {
    const type = String(request.headers()['content-type']);
    if (!/^image\/(webp|jpeg)$/.test(type))
      return problem(route, 415, 'MEDIA_UNSAFE_TYPE');
    return json(route, 201, {
      code: 'MEDIA_ACCEPTED',
      created: true,
      sha256: createHash('sha256').update(randomUUID()).digest('hex'),
      mimeType: type,
      width: 1200,
      height: 1200,
      sizeBytes: 1,
    });
  }
  return null;
}

/**
 * Intercepts the catalog backoffice (FC 029 F3d): the product list, the image upload and the
 * gallery of a product. Playwright's WebKit cannot read a Blob body from a request, so the
 * uploads are recorded inside the page instead: a wrapper of `fetch` decodes each image sent to
 * the media route and keeps its type and size. The interceptor judges the type as the API does
 * and answers without decoding. The publication (FC 116) counts each saved product and runs once
 * asked for.
 *
 * @param page - The page under test.
 * @param typed - With properties and product types (FC 147); none otherwise.
 * @param families - With products in sizes and colors, and loose ones to join (FC 148).
 * @returns A function that reads the uploads the page has sent so far, in order.
 */
export async function mockCatalogApi(
  page: Page,
  {
    typed = false,
    families = false,
  }: { typed?: boolean; families?: boolean } = {}
): Promise<() => Promise<Upload[]>> {
  await page.addInitScript(() => {
    const store: Upload[] = [];
    (globalThis as { __uploads?: Upload[] }).__uploads = store;
    const original = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (
        url.endsWith('/v1/admin/catalog/media') &&
        init?.body instanceof Blob
      ) {
        const bitmap = await createImageBitmap(init.body);
        store.push({
          type: init.body.type,
          width: bitmap.width,
          height: bitmap.height,
        });
      }
      return original(input, init);
    };
  });
  const product = { ...CATALOG_PRODUCT };
  const sized = familyCatalog();
  const plain = typed ? typedCatalog() : { groups: [], types: [] };
  const properties = families ? sized.properties : plain;
  if (!families) sized.families = [];
  // FC 116: each save waits to be published, and a publication runs until the test ends.
  const publication: E2ePublication = { pending: 0, startedAt: null };
  await page.route(
    'https://apiv1.yekora.mx/v1/admin/catalog/**',
    withCors(async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const answered = answerTypes(route, path, properties);
      if (answered) return answered;
      const ofFamilies = answerFamilies(route, path, sized);
      if (ofFamilies) return ofFamilies;
      if (path.endsWith('/products') && request.method() === 'GET')
        return json(route, 200, wholePage(families ? sized.loose : [product]));
      if (/\/products\/\d+$/.test(path) && request.method() === 'PATCH') {
        Object.assign(product, request.postDataJSON());
        publication.pending += 1;
        return json(route, 200, product);
      }
      const ofMedia = answerMedia(route, path);
      if (ofMedia) return ofMedia;
      if (path.endsWith('/media')) {
        const body = request.postDataJSON() as { images: object[] };
        product.gallery = body.images.map((image, sortOrder) => ({
          ...image,
          sortOrder,
          isPrimary: sortOrder === 0,
        }));
        return json(route, 200, product);
      }
      return problem(route, 404, 'CAT_NOT_FOUND');
    })
  );
  // Registered last, so it answers first.
  await page.route(
    'https://apiv1.yekora.mx/v1/admin/catalog/publish**',
    withCors((route) =>
      answerPublication(
        route,
        new URL(route.request().url()).pathname,
        publication
      )
    )
  );
  return () =>
    page.evaluate(
      () => (globalThis as { __uploads?: Upload[] }).__uploads ?? []
    );
}

/**
 * Opens the account menu of the header (FC 047 T2.4), where the sections of the account,
 * «Olvidar este dispositivo» and «Salir» live. It is a <details>, so it is opened only
 * when closed: a second click on its summary would fold it again.
 *
 * @param page - Any page of the site.
 */
export async function openAccountMenu(page: Page): Promise<void> {
  // The menu has grown past a small screen: the cookie notice, fixed at the bottom, would cover
  // its last entries, so a person answers it first, as the test does.
  const notice = page.getByRole('region', { name: 'Aviso de cookies' });
  if (await notice.isVisible()) {
    await notice.getByRole('button', { name: 'Entendido' }).click();
    await expect(notice).toBeHidden();
  }
  const menu = page.getByRole('banner').locator('details');
  if (await menu.evaluate((element) => !(element as HTMLDetailsElement).open)) {
    await menu.locator('summary').click();
  }
}

/**
 * Waits until the API confirmed the session (FC 135 T1.2). The greeting is no proof: the skeleton
 * paints it from the cache of the tab. The trail of the area is only drawn with a session.
 */
export async function waitForConfirmedSession(page: Page) {
  await expect(
    page.getByRole('main').getByRole('navigation', {
      name: /^(Dónde estás en tu cuenta|Where you are in your account)$/,
    })
  ).toBeVisible();
  await expect(page.locator('[data-session-skeleton]')).toHaveCount(0);
}

/**
 * Opens an address of the area without reloading, as Back or Forward would: the static server has
 * no fallback for the paths inside it. It waits for the session first, because before that the
 * area answers any move to an inside page by going back to its start (FC 101 F1).
 */
export async function openAccountPath(page: Page, path: string) {
  await waitForConfirmedSession(page);
  await page.evaluate((target) => {
    globalThis.history.pushState(null, '', target);
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

/**
 * The link of the footer to the same page in the other language (FC 143), once React owns it: until
 * then it is a plain link that remembers nothing, and the cookie notice may still cover it.
 */
export async function footerLanguage(page: Page) {
  const notice = page.getByRole('region', {
    name: /^(Aviso de cookies|Cookie notice)$/,
  });
  const link = page
    .getByRole('contentinfo')
    .getByRole('link', { name: /^(English|Español)$/ });
  await expect
    .poll(() =>
      link.evaluate((node) =>
        Object.keys(node).some((key) => key.startsWith('__reactProps'))
      )
    )
    .toBe(true);
  if (await notice.isVisible()) {
    await notice.getByRole('button').click();
    await expect(notice).toBeHidden();
  }
  return link;
}

/** A review of the emulated API (FC 094): what the buyer, the public list and the queue read. */
interface E2eReview {
  id: number;
  slug: string;
  rating: number;
  title: string;
  body: string;
  displayName: string;
  status: 'PENDING' | 'PUBLISHED' | 'REJECTED' | 'HIDDEN';
  rejectionCode: string | null;
  createdAt: string;
}

/** The product the buyer may review in the emulated account: one line of the delivered order. */
export const E2E_REVIEWABLE = 'e2e-mochila-ligera-28l';

/** The published reviews of the fixture's first product, as its static page already shows them. */
const E2E_PUBLISHED: E2eReview[] = [
  [3, 5, 'Ligero y firme'],
  [2, 4, 'Cumple'],
  [1, 4, 'Buena compra'],
].map(([id, rating, title]) => ({
  id: id as number,
  slug: 'e2e-arnes-alpino',
  rating: rating as number,
  title: title as string,
  body: `Opinión ${id}`,
  displayName: 'Ana F.',
  status: 'PUBLISHED',
  rejectionCode: null,
  createdAt: `2026-12-0${id}T10:00:00.000Z`,
}));

/**
 * Stands in for the reviews of the API (FC 094): the public list of a product with its star
 * filter, the buyer's reviews and the line it may review, a new review that waits for moderation
 * and the queue where the owner decides, one by one or in a batch (FC 125). Register it after
 * {@link mockAccountApi}: its routes answer before that mock's for the same paths. `pending` seeds
 * reviews that wait; `bulkCalls` collects the key and the ids of every batch.
 */
export async function mockReviewsApi(
  page: Page,
  options: {
    pending?: { title: string; rating: number }[];
    bulkCalls?: { key: string | undefined; ids: number[] }[];
  } = {}
): Promise<void> {
  const rows: E2eReview[] = [
    ...E2E_PUBLISHED,
    ...(options.pending ?? []).map(({ title, rating }, index) => ({
      id: 20 + index,
      slug: 'e2e-arnes-alpino',
      rating,
      title,
      body: `Texto de ${title}`,
      displayName: 'Luis G.',
      status: 'PENDING' as const,
      rejectionCode: null,
      createdAt: `2026-12-05T1${index}:00:00.000Z`,
    })),
  ];
  let eligible = true;
  await page.route(
    /^https:\/\/apiv1\.yekora\.mx\/v1\/catalog\/products\/[a-z0-9-]+\/reviews/,
    withCors(async (route) => {
      const rating = new URL(route.request().url()).searchParams.get('rating');
      const shown = rows.filter(
        (row) =>
          row.status === 'PUBLISHED' &&
          (rating === null || row.rating === Number(rating))
      );
      return json(route, 200, {
        ...wholePage(shown.map((row) => ({ ...row, verified: true }))),
        summary: {
          averageRating: 4.3,
          reviewCount: 3,
          distribution: { 1: 0, 2: 0, 3: 0, 4: 2, 5: 1 },
        },
      });
    })
  );
  await page.route(
    'https://apiv1.yekora.mx/v1/account/reviews**',
    withCors(async (route) => {
      const request = route.request();
      if (request.method() === 'GET') {
        return json(route, 200, {
          items: rows
            .filter((row) => row.displayName === 'Ana E.')
            .map((row) => ({
              ...row,
              editableUntil: '2027-01-05T10:00:00.000Z',
            })),
          eligible: eligible
            ? [
                {
                  orderItemId: 11,
                  orderNumber: E2E_ORDER,
                  slug: E2E_REVIEWABLE,
                },
              ]
            : [],
        });
      }
      const body = request.postDataJSON() as Record<string, unknown>;
      if (!solved(body.altcha)) {
        return problem(route, 400, 'BOT_CHALLENGE_FAILED');
      }
      if (/(?:http|www\.)/i.test(String(body.body))) {
        return problem(route, 400, 'REVIEW_TEXT_NOT_PLAIN');
      }
      eligible = false;
      rows.push({
        id: 40,
        slug: E2E_REVIEWABLE,
        rating: Number(body.rating),
        title: String(body.title),
        body: String(body.body),
        displayName: 'Ana E.',
        status: 'PENDING',
        rejectionCode: null,
        createdAt: '2026-12-08T10:00:00.000Z',
      });
      return json(route, 201, { id: 40, status: 'PENDING' });
    })
  );
  await page.route(
    'https://apiv1.yekora.mx/v1/admin/reviews**',
    withCors(async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'GET') {
        const status = url.searchParams.get('status');
        return json(
          route,
          200,
          wholePage(
            rows
              .filter((row) => status === null || row.status === status)
              .map((row) => ({
                ...row,
                locale: 'es-MX',
                rejectionReason: null,
                moderatedAt: null,
              }))
          )
        );
      }
      if (url.pathname.endsWith('/bulk-approve')) {
        const { ids } = request.postDataJSON() as { ids: number[] };
        options.bulkCalls?.push({
          key: request.headers()['idempotency-key'],
          ids,
        });
        const approved: number[] = [];
        const skipped: { id: number; code: string }[] = [];
        for (const id of [...new Set(ids)].sort((a, b) => a - b)) {
          const row = rows.find((candidate) => candidate.id === id);
          if (row === undefined) skipped.push({ id, code: 'REVIEW_NOT_FOUND' });
          else if (row.status === 'PENDING') {
            row.status = 'PUBLISHED';
            approved.push(id);
          } else skipped.push({ id, code: 'REVIEW_INVALID_TRANSITION' });
        }
        return json(route, 200, { approved, skipped });
      }
      const id = Number(url.pathname.split('/')[4]);
      const decision = request.postDataJSON() as {
        action: string;
        rejectionCode?: string;
      };
      const row = rows.find((candidate) => candidate.id === id);
      if (row === undefined) return problem(route, 404, 'REVIEW_NOT_FOUND');
      const next = {
        APPROVE: 'PUBLISHED',
        REJECT: 'REJECTED',
        HIDE: 'HIDDEN',
        RESTORE: 'PUBLISHED',
      }[decision.action] as E2eReview['status'];
      if (decision.action === 'REJECT' && !decision.rejectionCode) {
        return problem(route, 400, 'REVIEW_REASON_REQUIRED');
      }
      row.status = next;
      row.rejectionCode = decision.rejectionCode ?? null;
      return json(route, 200, { id, status: next });
    })
  );
}

/** One kind of mail of the emulated panel (FC 102), in one language, with the code's words. */
function e2eMailTemplate(
  eventType: 'ORDER_CONFIRMED' | 'PASSWORD_RESET',
  locale: 'es-MX' | 'en'
) {
  const editable = eventType === 'ORDER_CONFIRMED';
  const words =
    locale === 'en'
      ? { subject: 'We confirmed your order', paragraph: 'Hello.' }
      : { subject: 'Confirmamos tu pedido', paragraph: 'Hola.' };
  return {
    eventType,
    locale,
    category: 'buyer',
    editable,
    editableFields: editable ? ['subject', 'heading', 'paragraphs'] : [],
    allowedTokens: editable ? ['name', 'order', 'support'] : [],
    requiredTokens: editable ? ['order'] : [],
    source: 'default',
    version: 0,
    updatedAt: null,
    updatedByName: null,
    subject: words.subject,
    heading: words.subject,
    paragraphs: [words.paragraph],
    preview: {
      html: `<!DOCTYPE html><html lang="${locale}"><head><title>${words.subject}</title></head><body><main><h1>${words.subject}</h1><p>${words.paragraph}</p></main></body></html>`,
      text: words.paragraph,
    },
  };
}

/** A test the emulated panel received: its path, its key and the body it carried. */
export interface E2eMailTest {
  path: string;
  key: string | null;
  body: string | null;
}

/**
 * Stands in for the mail panel of the API (FC 102): the list of two kinds in both languages, one
 * rewritable and one locked, and the test (T1.3), queued five an hour and refused after that with
 * `429 TEST_MAIL_RATE_LIMITED`, as the API counts them. Register it after {@link mockAccountApi}:
 * its routes answer before that mock's for the same paths.
 *
 * @param page - The page whose API is emulated.
 * @returns The tests the page asked for, in order.
 */
export async function mockMailTemplatesApi(page: Page): Promise<E2eMailTest[]> {
  const tests: E2eMailTest[] = [];
  const templates = (['ORDER_CONFIRMED', 'PASSWORD_RESET'] as const).flatMap(
    (kind) =>
      (['es-MX', 'en'] as const).map((locale) => e2eMailTemplate(kind, locale))
  );
  await page.route(
    'https://apiv1.yekora.mx/v1/admin/mail/templates**',
    withCors(async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === 'GET') return json(route, 200, { templates });
      if (!path.endsWith('/test-send')) return problem(route, 404, 'NOT_FOUND');
      tests.push({
        path,
        key: request.headers()['idempotency-key'] ?? null,
        body: request.postData(),
      });
      const queued = tests.filter((test) => test.key !== null).length;
      return queued > 5
        ? problem(route, 429, 'TEST_MAIL_RATE_LIMITED')
        : json(route, 202, { code: 'TEST_MAIL_QUEUED' });
    })
  );
  return tests;
}

/**
 * Nothing sticks out of a phone, and every control of a form can be tapped (44 px, or its label).
 *
 * @param page - The page under test.
 * @param scope - What holds the controls.
 */
export async function expectFitsPhone(
  page: Page,
  scope: Locator
): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const small = await scope.evaluate((form) =>
    [...form.querySelectorAll('button, select, input, summary')]
      .map((control) => control.closest('label') ?? control)
      .filter((target) => {
        const { width, height } = target.getBoundingClientRect();
        return width > 0 && (height < 43.5 || width < 43.5);
      })
      .map((target) => target.outerHTML.slice(0, 120))
  );
  expect(small).toEqual([]);
}
