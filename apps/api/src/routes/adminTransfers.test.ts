/**
 * FC 131 evidence of `/v1/admin/inventory/transfers`: what each route accepts, the stores the
 * person reaches given to each step, once per Idempotency-Key, every refusal as its problem and
 * the 405 of every edit (T2.9). The steps are a double here, and have their own tests; who may use
 * each route is proved with the real guard in adminInventory.test.ts.
 */
import fastify, { type FastifyInstance } from 'fastify';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { Db, Transactional } from '../services/db';
import * as transfers from '../services/stockTransfers';
import { registerAdminTransferRoutes } from './adminTransfers';

vi.mock('../services/stockTransfers', () => ({
  cancelTransfer: vi.fn(),
  createTransfer: vi.fn(),
  dispatchTransfer: vi.fn(),
  getTransfer: vi.fn(),
  listTransfers: vi.fn(),
  receiveTransfer: vi.fn(),
}));

const steps = vi.mocked(transfers);
const NOW = new Date('2026-12-24T18:00:00Z');
const PATH = '/v1/admin/inventory/transfers';
const VIEW = { id: 6 } as never;
/** The person works in the store 4; the store 7 is active too. */
const db = {
  query: async (sql: string) =>
    sql.startsWith('SELECT l.id')
      ? [4, 7].map((id) => ({ id, is_active: 1, member: id === 4 ? 1 : 0 }))
      : [],
  transaction(work: (tx: unknown) => Promise<unknown>) {
    return work(this);
  },
} as unknown as Db & Transactional;

let app: FastifyInstance;

beforeAll(async () => {
  app = fastify();
  app.decorateRequest('user', null);
  app.addHook('preHandler', async (request) => {
    request.user = { userId: 'person-1', roles: ['staff_orders'] } as never;
  });
  registerAdminTransferRoutes(app, { db, now: () => NOW });
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  for (const step of Object.values(steps)) step.mockReset();
});

const send = (
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
  key: string | null = 'key-1'
) =>
  app.inject({
    method,
    url,
    payload,
    headers: key === null ? {} : { 'idempotency-key': key },
  });

const NEW = {
  fromLocationId: 4,
  toLocationId: 7,
  reason: 'Surtir la tienda',
  items: [{ productId: 11, quantity: 6 }],
};
const COUNT = { items: [{ productId: 11, quantityReceived: 6 }] };
/** Who acts, as every step receives it. */
const ACTOR = expect.objectContaining({
  userId: 'person-1',
  reached: [4],
  now: NOW,
});

describe('the steps of a transfer', () => {
  it('asks for one: 201', async () => {
    steps.createTransfer.mockResolvedValue(VIEW);
    const answer = await send('POST', PATH, NEW);
    expect(answer.statusCode).toBe(201);
    expect(answer.json()).toEqual({ id: 6 });
    expect(steps.createTransfer).toHaveBeenCalledWith(db, NEW, ACTOR);
  });

  it('receives, sends and cancels one: 200', async () => {
    steps.receiveTransfer.mockResolvedValue(VIEW);
    steps.dispatchTransfer.mockResolvedValue(VIEW);
    steps.cancelTransfer.mockResolvedValue(VIEW);
    for (const [name, payload] of [
      ['receive', COUNT],
      ['dispatch', undefined],
      ['cancel', undefined],
    ] as const) {
      const answer = await send('POST', `${PATH}/6/${name}`, payload);
      expect(answer.statusCode).toBe(200);
    }
    expect(steps.receiveTransfer).toHaveBeenCalledWith(db, 6, COUNT, ACTOR);
    expect(steps.dispatchTransfer).toHaveBeenCalledWith(db, 6, ACTOR);
    expect(steps.cancelTransfer).toHaveBeenCalledWith(db, 6, ACTOR);
  });

  it.each([
    ['TRANSFER_NOT_FOUND', 404],
    ['TRANSFER_STATUS_CONFLICT', 409],
    ['TRANSFER_LOCATION_INACTIVE', 409],
    ['TRANSFER_PRODUCT_NOT_FOUND', 404],
    ['TRANSFER_STOCK_INSUFFICIENT', 409],
    ['TRANSFER_FOUR_EYES_REQUIRED', 403],
    ['TRANSFER_QUANTITY_INVALID', 400],
    ['TRANSFER_NOTE_REQUIRED', 400],
    ['LOCATION_ACCESS_FORBIDDEN', 403],
    ['INV_STOCK_CAP_EXCEEDED', 400],
  ] as const)('answers %s with a %i', async (code, status) => {
    steps.receiveTransfer.mockResolvedValue(code);
    const answer = await send('POST', `${PATH}/6/receive`, COUNT);
    expect(answer.statusCode).toBe(status);
    expect(answer.json()).toMatchObject({ status, detail: code });
  });

  it('needs a key', async () => {
    const answer = await send('POST', PATH, NEW, null);
    expect(answer.statusCode).toBe(400);
    expect(answer.json().detail).toBe('IDEMP_KEY_MISSING');
    expect(steps.createTransfer).not.toHaveBeenCalled();
  });

  it.each([
    ['the same store twice', PATH, { ...NEW, toLocationId: 4 }],
    ['no product', PATH, { ...NEW, items: [] }],
    ['a product twice', PATH, { ...NEW, items: [NEW.items[0], NEW.items[0]] }],
    ['a bad id to receive', `${PATH}/x/receive`, COUNT],
    ['a bad count', `${PATH}/6/receive`, {}],
    ['a bad id to send', `${PATH}/0/dispatch`, undefined],
  ])('refuses %s with a 400', async (_name, url, payload) => {
    const answer = await send('POST', url, payload);
    expect(answer.statusCode).toBe(400);
    expect(answer.json().detail).toBe('TRANSFER_VALIDATION_ERROR');
  });

  it.each(['abc', 'Pedir a ana@example.test', 'Llamar al 5512345678'])(
    'refuses a reason that is too short or names someone: %s',
    async (reason) => {
      const answer = await send('POST', PATH, { ...NEW, reason });
      expect(answer.statusCode).toBe(400);
      expect(answer.json().detail).toBe('INV_REASON_INVALID');
    }
  );
});

describe('reading the transfers', () => {
  it('lists those of the stores of the person, or of the one it names', async () => {
    steps.listTransfers.mockResolvedValue({ items: [] } as never);
    expect((await send('GET', PATH)).statusCode).toBe(200);
    expect(steps.listTransfers).toHaveBeenLastCalledWith(db, {
      userId: 'person-1',
      locationIds: [4],
      status: null,
      limit: 50,
      cursor: null,
    });
    await send('GET', `${PATH}?locationId=4&status=IN_TRANSIT&limit=5`);
    expect(steps.listTransfers).toHaveBeenLastCalledWith(
      db,
      expect.objectContaining({ status: 'IN_TRANSIT', limit: 5 })
    );
  });

  it.each([
    ['locationId=7', 403, 'LOCATION_ACCESS_FORBIDDEN'],
    ['locationId=99', 404, 'LOCATION_NOT_FOUND'],
    ['status=LOST', 400, 'INVALID_QUERY_PARAMS'],
    ['limit=0', 400, 'INVALID_LIMIT'],
  ])('refuses ?%s', async (query, status, code) => {
    const answer = await send('GET', `${PATH}?${query}`);
    expect(answer.statusCode).toBe(status);
    expect(answer.json().detail).toBe(code);
  });

  it('answers one, a 404 when there is none for them, and a 400 to a bad id', async () => {
    steps.getTransfer.mockResolvedValueOnce(VIEW).mockResolvedValueOnce(null);
    expect((await send('GET', `${PATH}/6`)).json()).toEqual({ id: 6 });
    expect(steps.getTransfer).toHaveBeenCalledWith(db, 6, {
      userId: 'person-1',
      reached: [4],
    });
    const none = await send('GET', `${PATH}/6`);
    expect(none.statusCode).toBe(404);
    expect(none.json().detail).toBe('TRANSFER_NOT_FOUND');
    expect((await send('GET', `${PATH}/x`)).statusCode).toBe(400);
  });
});

describe('a transfer is never edited or erased (T2.9)', () => {
  it.each([
    [PATH, 'GET, HEAD, POST'],
    [`${PATH}/6`, 'GET, HEAD'],
  ])('answers 405 on %s', async (url, allow) => {
    for (const method of ['PUT', 'PATCH', 'DELETE'] as const) {
      const answer = await send(method, url);
      expect(answer.statusCode).toBe(405);
      expect(answer.headers.allow).toBe(allow);
      expect(answer.json().detail).toBe('INV_LEDGER_IMMUTABLE');
    }
  });
});
