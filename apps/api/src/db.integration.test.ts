/**
 * Real-SQL suite (FC 025 T1.2 S): the API's own services against a migrated MariaDB, with the
 * real pool and no fake `Db`. Only the Database (SQL) job runs it (vitest.db.config.ts), after
 * it has applied migrations 001–008 to its `yekora_ci` service.
 *
 * The payment processors are stand-ins: they live outside the database, and what is under test
 * is the SQL around them. The tests share one database and run in order.
 */
import {
  listMovements,
  listStock,
  receiveStockBatch,
  recordManualMovement,
} from './services/inventoryLedger';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import mysql from 'mysql2/promise';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { PaymentsConfig } from './config';
import { PERMISSIONS } from './lib/permissions';
import { createRole, listRoles, patchRole } from './services/adminRoles';
import {
  webWarehouseId,
  createLocation,
  listActiveLocationDirectory,
  listLocations,
  namesUnknownLocation,
  replaceUserLocations,
  updateLocation,
} from './services/locations';
import {
  createStaff,
  listStaff,
  resendStaffInvite,
  updateStaff,
} from './services/staffUsers';
import { auditTrail, recordAudit } from './services/audit';
import {
  createBrand,
  createFacetGroup,
  createFacetValue,
  createProductType,
  listBrands,
  listFacets,
  listProductTypes,
  updateBrand,
  updateFacetGroup,
  updateFacetValue,
  updateProductType,
} from './services/catalogAdmin';
import {
  findProduct,
  findProductDisciplines,
  findProductMedia,
  findProductProperties,
  listLiveCatalog,
  listProducts,
} from './services/catalog';
import { assembleCatalogSnapshot } from './services/catalogAssembly';
import {
  addVariants,
  createFamily,
  updateFamily,
} from './services/catalogFamilies';
import { createCheckout, expireOverdueOrders } from './services/checkout';
import { mergeProducts } from './services/familyMerge';
import { familyOfProduct } from './services/familyMembers';
import { listAdminFamilies } from './services/familyReads';
import {
  createReview,
  editReview,
  moderateReview,
  ownReviews,
  productReviewBlock,
  publishedReviews,
  reviewQueue,
} from './services/reviews';
import {
  previewEligibleOrders,
  purgeEligibleOrders,
  setOrderLegalHold,
} from './services/orderRetention';
import { decryptPii, encryptPii } from './services/checkoutCrypto';
import {
  codeHash,
  decryptTotpSecret,
  encryptTotpSecret,
  newToken,
  tokenHash,
} from './services/authCrypto';
import { rememberDevice } from './services/trustedDevices';
import {
  createProduct,
  listAdminProducts,
  readAdminProduct,
  replaceGallery,
  updateProduct,
} from './services/catalogProducts';
import {
  accountDelivery,
  createAddress,
  deleteAddress,
  listAddresses,
  updateAddress,
  updateProfile,
} from './services/accountAddresses';
import {
  readFiscalProfile,
  saveFiscalProfile,
} from './services/fiscalProfiles';
import {
  closeOneSession,
  forgetOneDevice,
  listDevices,
  listSessions,
  passwordHashOf,
  storePassword,
} from './services/accountSecurity';
import {
  deleteAccount,
  exportAccount,
  exportsInTheLastHour,
  hasStaffHistory,
  isActiveAccount,
  lockAccount,
  pendingOperations,
  readPreferences,
  savePreferences,
} from './services/accountPrivacy';
import {
  listInvoiceRequests,
  orderInvoiceState,
  requestInvoice,
} from './services/invoiceRequests';
import {
  closeInvoiceRequest,
  readInvoiceFile,
  uploadInvoice,
} from './services/invoicesService';
import { createDb } from './services/db';
import { createPublishStatus } from './services/publishStatus';
import {
  listMailTemplates,
  resetMailTemplate,
  saveMailTemplate,
  testSendMailTemplate,
} from './services/mailTemplates';
import { readStoredOverrides } from './services/mailWords';
import {
  confirmReturn,
  findReturnToMove,
  readCounterOrder,
  listBuyerReturns,
  listReturns,
  prepareReturn,
  reassignReturn,
  refuseReturnConfirmation,
  requestReturn,
} from './services/returnsService';
import {
  cancelTransfer,
  createTransfer,
  dispatchTransfer,
  getTransfer,
  listTransfers,
  receiveTransfer,
} from './services/stockTransfers';
import { ensureCustomer, linkedCustomer } from './services/stripeCustomer';
import { runIdempotent } from './services/idempotency';
import { inspectMedia, readMedia, storeMedia } from './services/media';
import {
  capabilitiesOf,
  closeSession,
  createCustomer,
  disableTotp,
  enableTotp,
  failChallenge,
  findUserByEmail,
  liveChallenge,
  markEmailVerified,
  openChallenge,
  openSession,
  passEmailChallenge,
  savePendingTotp,
  sessionUser,
  totpOf,
  useBackupCode,
} from './services/identity';
import { findOrder, listOrders, orderSearchOf } from './services/orderReads';
import { posProducts, sellAtCounter } from './services/posCheckout';
import { posReceipt } from './services/posReceipt';
import {
  closeShift,
  openShift,
  pendingCashReturns,
} from './services/posShifts';
import { assertPaymentsModeApproved } from './services/paymentsModeGate';
import { readModeHistory } from './services/paymentsModeSwitch';
import {
  disableMaintenance,
  enableMaintenance,
  endDeployMaintenance,
  readMaintenance,
  startDeployMaintenance,
} from './services/maintenance';
import { isEffectivelyActive } from './services/maintenanceGates';
import { provisionOwner, recoverOwner } from './services/ownerProvision';
import { enqueueMail } from './services/outbox';
import { createOutboxDispatcher } from './services/outboxDispatcher';
import {
  completeReset,
  liveReset,
  mailResetLink,
} from './services/passwordResets';
import { hashPassword } from './services/passwords';
import type { PaymentProcessorPort } from './services/paymentPort';
import {
  readShippingAdmin,
  updateShippingConfig,
  updateShippingRules,
} from './services/shippingAdmin';
import { createTableRateProvider } from './services/shippingRates';
import type { ShippingRateProvider } from './services/shippingPort';
import {
  cancelBuyerOrder,
  closeBuyerPayment,
  resolveOrderReview,
  transitionOrder,
} from './services/ordersFsm';
import { receiveWebhook } from './services/webhooks';
import { quoteCart } from './services/cartQuote';
import {
  commitCoupon,
  createCoupon,
  createPromotion,
  linkedToScope,
  listCoupons,
  listPromotions,
  patchCoupon,
  patchPromotion,
} from './services/pricing';
import { crmCustomerDetailSchema } from '../../../lib/account/crmTypes';
import { buyerReturnListSchema } from '../../../lib/account/returnTypes';
import {
  addNote,
  assignTag,
  createTag,
  listCustomers,
  listTags,
  metricsOf,
  patchTag,
  readCustomer,
  unassignTag,
} from './services/crm';
import {
  cancelCampaign,
  createDraft,
  launchCampaign,
  listCampaigns,
  previewAudience,
  unsubscribe,
} from './services/campaigns';
import { readUnsubscribeToken } from './services/campaignTokens';
import {
  addStockAlert,
  addWishlistItem,
  listStockAlerts,
  listWishlist,
  removeAllStockAlerts,
  removeStockAlert,
  removeWishlistItem,
} from './services/engagement';
import { createAutoPublish } from './services/autoPublish';

// Refuse any other database: this suite writes products, orders and payments.
const DB_NAME = process.env.DB_NAME;
if (DB_NAME !== 'yekora_ci') {
  throw new Error(
    `db.integration.test.ts runs only on yekora_ci, not ${DB_NAME}`
  );
}

const CONNECTION = {
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER ?? 'root',
  password: process.env.DB_PASSWORD ?? '',
  database: DB_NAME,
};
const db = createDb(CONNECTION);

const NOW = new Date('2026-11-02T18:00:00Z');
/** The web warehouse, read once: no store is known by its number (FC 127). */
let WEB = 0;
const MINUTE = 60_000;

const payments: PaymentsConfig = {
  mode: 'sandbox',
  siteUrl: 'https://yekora.mx',
  apiUrl: 'https://apiv1.yekora.mx',
  stripe: null,
  mercadoPago: null,
  checkout: {
    piiKey: Buffer.alloc(32, 9),
    emailPepper: 'e'.repeat(32),
    tokenPepper: 't'.repeat(32),
  },
};

/** A processor that opens sessions (or refuses to) and reports one paid charge. */
function processor(
  over: Partial<PaymentProcessorPort> = {}
): PaymentProcessorPort {
  return {
    async createSession(request) {
      return {
        reference: `ref-${request.orderNumber}`,
        redirectUrl: 'https://checkout.example/pay',
        remoteExpiresAt: new Date(request.expiresAt.getTime() - 30 * MINUTE),
      };
    },
    verifyWebhook: () => null,
    fetchPayment: async () => {
      throw new Error('no payment');
    },
    ping: async () => true,
    ...over,
  };
}

const shipping = createTableRateProvider(db);

const deps = (over: Partial<Parameters<typeof createCheckout>[0]> = {}) => ({
  db,
  rate: async () => null,
  shipping,
  processors: { STRIPE: processor() },
  payments,
  now: () => NOW,
  ...over,
});

/** A card checkout of one line to Zacatecas, at the quoted total. */
const body = (sku: string, quantity: number, total: number) => ({
  items: [{ sku, quantity }],
  method: 'CARD',
  customer: {
    name: 'Ana Flores',
    email: 'ana@example.com',
    phone: '4929421780',
  },
  address: {
    street: 'Av. Barones',
    exteriorNumber: '209',
    neighborhood: 'Las Américas',
    municipality: 'Guadalupe',
    stateCode: 'ZAC',
    postalCode: '98612',
  },
  privacyConsent: true,
  expectedTotalMxnCents: total,
});

// 1 850.00 MXN with VAT, plus the flat 150.00 shipping rule below.
const PRICE = 185_000;
const TOTAL_ONE = PRICE + 15_000;

/** The units of a product in a store, the web warehouse unless told otherwise. */
async function stockOf(sku: string, locationId = WEB) {
  const [row] = await db.query<{ stock: number; reserved_stock: number }>(
    'SELECT ls.stock, ls.reserved_stock FROM location_stock ls JOIN products p ON p.id = ls.product_id WHERE p.sku = ? AND ls.location_id = ?',
    [sku, locationId]
  );
  return { stock: Number(row.stock), reserved: Number(row.reserved_stock) };
}

async function orderOf(orderNumber: string) {
  const [row] = await db.query<{
    id: number;
    status_id: number;
    paid_at: Date | null;
  }>('SELECT id, status_id, paid_at FROM orders WHERE order_number = ?', [
    orderNumber,
  ]);
  return {
    id: Number(row.id),
    status: Number(row.status_id),
    paidAt: row.paid_at,
  };
}

/** A checkout that must succeed; returns its order number. */
async function checkout(sku: string, over: Parameters<typeof deps>[0] = {}) {
  const outcome = await createCheckout(
    deps(over),
    body(sku, 1, TOTAL_ONE),
    'es-MX'
  );
  if (!outcome.ok) throw new Error(`checkout refused: ${outcome.code}`);
  return outcome.session.orderNumber;
}

async function addProduct(sku: string, slug: string, stock: number) {
  await db.query(
    "INSERT INTO products (sku, slug, category_id, name_es, name_en, description_es, description_en, price_mxn_cents, weight_grams, length_mm, width_mm, height_mm, shipping_class_id) SELECT ?, ?, c.id, 'Mochila de prueba', 'Test backpack', 'Producto de la suite de SQL real.', 'Real-SQL suite product.', ?, 1200, 500, 300, 200, k.id FROM categories c JOIN shipping_classes k ON k.slug = 'estandar' WHERE c.slug = 'senderismo'",
    [sku, slug, PRICE]
  );
  await db.query(
    'INSERT INTO location_stock (location_id, product_id, stock) SELECT ?, id, ? FROM products WHERE sku = ?',
    [WEB, stock, sku]
  );
}

/** What a write left, or the test fails with its refusal. */
function saved<T extends object>(change: { after: T } | object | string): T {
  if (typeof change === 'object' && 'after' in change) return change.after as T;
  throw new Error(JSON.stringify(change));
}

/** The migration of the product families (FC 148 F0), which two cases take down and bring back. */
const FAMILIES =
  '045_V0.194.0_FC148-F0_20261231_product_families_and_sku_inventory_fields.sql';

/** Runs each statement of a file of the migration, read from it so that both can never differ. */
async function runMigrationFile(name: string) {
  const statements = readFileSync(`migrations/${name}`, 'utf8')
    .replace(/^--.*$/gm, '')
    .split(/;\s*$/m)
    .map((statement) => statement.trim())
    .filter(Boolean);
  await statements.reduce<Promise<unknown>>(
    (before, statement) => before.then(() => db.query(statement)),
    Promise.resolve()
  );
}

/** Deletes a product of the suite, with the stock that holds it. */
async function dropProduct(id: number) {
  await db.query('DELETE FROM location_stock WHERE product_id = ?', [id]);
  await db.query('DELETE FROM products WHERE id = ?', [id]);
}

/**
 * Every row of a list that moves by cursor, read one at a time: the page asked for, then the one
 * its cursor points to, until there is none (FC 084 T2.6: no gap and no repeat).
 */
async function walk<Row, Key extends object>(
  page: (
    cursor: Key | null
  ) => Promise<{ items: Row[]; nextCursor: string | null }>
): Promise<Row[]> {
  const rows: Row[] = [];
  let cursor: Key | null = null;
  do {
    const answer: { items: Row[]; nextCursor: string | null } =
      await page(cursor);
    rows.push(...answer.items);
    cursor =
      answer.nextCursor === null
        ? null
        : (JSON.parse(
            Buffer.from(answer.nextCursor, 'base64url').toString()
          ) as Key);
  } while (cursor !== null);
  return rows;
}

/** The oldest account of the suite, for the writes that record who acted. */
async function anyUserId(): Promise<string> {
  const [user] = await db.query<{ id: string }>(
    'SELECT id FROM users ORDER BY created_at LIMIT 1'
  );
  return user.id;
}

beforeAll(async () => {
  WEB = await webWarehouseId(db);
  await db.query(
    // Migration 014 seeds the row (ZONE_RATE); this suite prices with the flat national rate below.
    'INSERT INTO shipping_configs (id, active_strategy_id, is_free_shipping_active) VALUES (1, 1, 0) ON DUPLICATE KEY UPDATE active_strategy_id = 1, is_free_shipping_active = 0'
  );
  await db.query(
    'INSERT INTO shipping_rules (strategy_id, rate_mxn_cents) VALUES (1, 15000)'
  );
  await addProduct('ITEST-PACK', 'itest-pack', 5);
  await addProduct('ITEST-LAST', 'itest-last', 1);
});

afterAll(async () => {
  await db.close();
});

describe('catalog (catalog.ts)', () => {
  it('lists and finds the active products through their category join, with no level (FC 048)', async () => {
    const page = await listProducts(db, {
      discipline: 'senderismo',
      sort: 'name',
      lang: 'es-MX',
      page: 1,
      pageSize: 24,
    });
    expect(page.items.map((p) => p.sku)).toEqual(
      expect.arrayContaining(['ITEST-PACK', 'ITEST-LAST'])
    );
    expect(page.total).toBeGreaterThanOrEqual(2);
    const found = await findProduct(db, 'itest-pack');
    expect(found).toMatchObject({ sku: 'ITEST-PACK' });
    expect(found).not.toHaveProperty('level');
  });
});

describe('the brand in the public catalog on real SQL (catalog.ts, FC 047 T0.2)', () => {
  const BRAND_QUERY = {
    discipline: 'senderismo',
    sort: 'name',
    lang: 'es-MX',
    page: 1,
    pageSize: 50,
  } as const;
  const brandOf = async (slug: string) =>
    (await findProduct(db, slug))?.brand_name;

  beforeAll(async () => {
    await db.query(
      "INSERT INTO brands (slug, name, is_active) VALUES ('itest-pub-activa', 'Activa ITEST', 1), ('itest-pub-retirada', 'Retirada ITEST', 0)"
    );
    await addProduct('ITEST-BRAND', 'itest-brand', 1);
    await addProduct('ITEST-OLD', 'itest-old', 1);
    await db.query(
      "UPDATE products SET brand_id = (SELECT id FROM brands WHERE slug = 'itest-pub-activa') WHERE sku = 'ITEST-BRAND'"
    );
    await db.query(
      "UPDATE products SET brand_id = (SELECT id FROM brands WHERE slug = 'itest-pub-retirada') WHERE sku = 'ITEST-OLD'"
    );
  });

  it('gives a product its active brand, in the listing and in its own page', async () => {
    const page = await listProducts(db, BRAND_QUERY);
    expect(page.items.find((p) => p.sku === 'ITEST-BRAND')).toMatchObject({
      brand: 'itest-pub-activa',
      brand_name: 'Activa ITEST',
    });
    expect(await findProduct(db, 'itest-brand')).toMatchObject({
      brand: 'itest-pub-activa',
      brand_name: 'Activa ITEST',
    });
  });

  it('still shows a product without a brand, or whose brand is retired, with none', async () => {
    const page = await listProducts(db, BRAND_QUERY);
    expect(page.items.find((p) => p.sku === 'ITEST-PACK')).toMatchObject({
      brand: null,
      brand_name: null,
    });
    expect(page.items.some((p) => p.sku === 'ITEST-OLD')).toBe(true);
    expect(await brandOf('itest-old')).toBeNull();
    expect(page.total).toBeGreaterThanOrEqual(4);
  });
});

describe('checkout (checkout.ts, cartQuote.ts, shippingRates.ts)', () => {
  it('quotes with the real shipping rule, reserves the unit and writes the order and its line', async () => {
    const orderNumber = await checkout('ITEST-PACK');
    expect(await stockOf('ITEST-PACK')).toEqual({ stock: 5, reserved: 1 });
    const order = await orderOf(orderNumber);
    expect(order.status).toBe(1);
    const [line] = await db.query<{
      quantity: number;
      line_total_mxn_cents: number;
    }>(
      'SELECT quantity, line_total_mxn_cents FROM order_items WHERE order_id = ?',
      [order.id]
    );
    expect(line).toMatchObject({ quantity: 1, line_total_mxn_cents: PRICE });
  });

  it('refuses with 409 INSUFFICIENT_STOCK when another buyer takes the last unit after the quote', async () => {
    // The quote has read the stock when shipping is priced; another buyer reserves the unit then.
    const raced: ShippingRateProvider = {
      async quote(request) {
        await db.query(
          'UPDATE location_stock ls JOIN products p ON p.id = ls.product_id SET ls.reserved_stock = ls.reserved_stock + 1 WHERE p.sku = ?',
          ['ITEST-LAST']
        );
        return shipping.quote(request);
      },
    };
    const outcome = await createCheckout(
      deps({ shipping: raced }),
      body('ITEST-LAST', 1, TOTAL_ONE),
      'es-MX'
    );
    expect(outcome).toEqual({
      ok: false,
      status: 409,
      code: 'INSUFFICIENT_STOCK',
    });
    // The other buyer's unit stays reserved and nothing of the refused order was kept.
    expect(await stockOf('ITEST-LAST')).toEqual({ stock: 1, reserved: 1 });
    await db.query(
      'UPDATE location_stock ls JOIN products p ON p.id = ls.product_id SET ls.reserved_stock = 0 WHERE p.sku = ?',
      ['ITEST-LAST']
    );
  });

  it('cancels the order and gives the stock back when the processor fails', async () => {
    const before = await stockOf('ITEST-PACK');
    const failing = processor({
      createSession: async () => {
        throw new Error('processor down');
      },
    });
    const outcome = await createCheckout(
      deps({ processors: { STRIPE: failing } }),
      body('ITEST-PACK', 1, TOTAL_ONE),
      'es-MX'
    );
    expect(outcome).toEqual({
      ok: false,
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });
    expect(await stockOf('ITEST-PACK')).toEqual(before);
    const [cancelled] = await db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM orders WHERE status_id = 4'
    );
    expect(Number(cancelled.n)).toBe(1);
  });

  it('expires overdue orders with the UPDATE … JOIN and releases their units', async () => {
    const orderNumber = await checkout('ITEST-PACK');
    const reserved = (await stockOf('ITEST-PACK')).reserved;
    const [method] = await db.query<{ hold_minutes: number }>(
      "SELECT hold_minutes FROM payment_methods WHERE code = 'CARD'"
    );
    const later = new Date(
      NOW.getTime() + (Number(method.hold_minutes) + 1) * MINUTE
    );
    expect(await expireOverdueOrders(db, later)).toBe(2);
    expect((await orderOf(orderNumber)).status).toBe(3);
    expect((await stockOf('ITEST-PACK')).reserved).toBe(reserved - 2);
  });
});

describe('webhook settlement (webhooks.ts)', () => {
  it('marks the order PAID, sells its stock, records the event once and ignores the replay', async () => {
    const orderNumber = await checkout('ITEST-PACK');
    const before = await stockOf('ITEST-PACK');
    const stripe = processor({
      verifyWebhook: () => ({
        eventId: 'evt_itest_1',
        type: 'checkout.session.completed',
        resourceId: 'cs_itest_1',
      }),
      fetchPayment: async () => ({
        paid: true,
        amountMxnCents: TOTAL_ONE,
        currency: 'MXN',
        orderNumber,
        processorStatus: 'paid',
      }),
    });
    const webhookDeps = {
      db,
      processors: { STRIPE: stripe },
      payments,
      now: () => NOW,
    };
    const input = { rawBody: Buffer.from('{}'), headers: {}, query: {} };

    expect(await receiveWebhook(webhookDeps, 'STRIPE', input)).toEqual({
      status: 200,
      code: 'ORDER_PAID',
    });
    const order = await orderOf(orderNumber);
    expect(order.status).toBe(2);
    expect(order.paidAt).not.toBeNull();
    expect(await stockOf('ITEST-PACK')).toEqual({
      stock: before.stock - 1,
      reserved: before.reserved - 1,
    });

    expect(await receiveWebhook(webhookDeps, 'STRIPE', input)).toEqual({
      status: 200,
      code: 'IDEMPOTENT_IGNORED',
    });
    const [events] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM payment_events WHERE event_id = 'evt_itest_1'"
    );
    expect(Number(events.n)).toBe(1);
    expect((await stockOf('ITEST-PACK')).stock).toBe(before.stock - 1);
  });

  it('refunds a paid order in full: REFUNDED, the unit back on the shelf, one notice, paid_at kept, and the replay changes nothing (FC 069)', async () => {
    const orderNumber = await checkout('ITEST-PACK');
    const before = await stockOf('ITEST-PACK');
    let event = {
      eventId: 'evt_itest_pay_69',
      type: 'checkout.session.completed',
      resourceId: 'cs_itest_69',
    };
    const stripe = processor({
      verifyWebhook: () => event,
      fetchPayment: async () => ({
        paid: true,
        amountMxnCents: TOTAL_ONE,
        currency: 'MXN',
        orderNumber,
        processorStatus: 'paid',
      }),
      fetchRefund: async () => ({
        sessionId: 'cs_itest_69',
        orderNumber,
        amountMxnCents: TOTAL_ONE,
        refundedMxnCents: TOTAL_ONE,
        currency: 'MXN',
        refundIds: ['re_itest_69'],
      }),
    });
    const webhookDeps = {
      db,
      processors: { STRIPE: stripe },
      payments,
      now: () => NOW,
    };
    const input = { rawBody: Buffer.from('{}'), headers: {}, query: {} };
    await receiveWebhook(webhookDeps, 'STRIPE', input);
    const paid = await orderOf(orderNumber);
    expect(paid.status).toBe(2);

    event = {
      eventId: 'evt_itest_refund_69',
      type: 'charge.refunded',
      resourceId: 'ch_itest_69',
    };
    expect(await receiveWebhook(webhookDeps, 'STRIPE', input)).toEqual({
      status: 200,
      code: 'REFUND_PROCESSED',
    });
    const refunded = await orderOf(orderNumber);
    expect(refunded.status).toBe(5);
    expect(refunded.paidAt).toEqual(paid.paidAt);
    expect(await stockOf('ITEST-PACK')).toEqual({
      stock: before.stock,
      reserved: before.reserved - 1,
    });
    const [notices] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM outbox_events WHERE event_type = 'ORDER_REFUNDED'"
    );
    expect(Number(notices.n)).toBe(1);

    // The same refund again, as another event: the order is already REFUNDED.
    event = { ...event, eventId: 'evt_itest_refund_69_again' };
    expect(await receiveWebhook(webhookDeps, 'STRIPE', input)).toEqual({
      status: 200,
      code: 'IDEMPOTENT_IGNORED',
    });
    expect((await stockOf('ITEST-PACK')).stock).toBe(before.stock);
  });
});

describe('constraints MariaDB enforces (CHECK and FOREIGN KEY)', () => {
  // The message names the constraint. The error code is not used: mysql2 labels MariaDB's 4025
  // (CHECK failed) with the name MySQL gives that number, which is another error.
  it.each([
    [
      'more units reserved than in stock (ck_location_stock_reserved)',
      "UPDATE location_stock ls JOIN products p ON p.id = ls.product_id SET ls.reserved_stock = ls.stock + 1 WHERE p.sku = 'ITEST-PACK'",
      'ck_location_stock_reserved',
    ],
    [
      'an order total that is not items plus shipping (ck_orders_total)',
      'UPDATE orders SET total_mxn_cents = total_mxn_cents + 1 WHERE status_id = 2',
      'ck_orders_total',
    ],
    [
      'a paid order without its payment date (ck_orders_paid_at)',
      'UPDATE orders SET paid_at = NULL WHERE status_id = 2',
      'ck_orders_paid_at',
    ],
    [
      'a product in a category that does not exist (fk_products_category)',
      "UPDATE products SET category_id = 65535 WHERE sku = 'ITEST-PACK'",
      'fk_products_category',
    ],
  ])('rejects %s', async (_case, sql, constraint) => {
    await expect(db.query(sql)).rejects.toThrow(`CONSTRAINT \`${constraint}\``);
  });
});

describe('identity schema of migration 004 (FC 028 F0)', () => {
  const USER = '00000000-0000-4000-8000-000000000028';
  const ARGON =
    '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNoaGFzaA';

  it('gives admin every permission but roles:manage and orders:retention (FC 072, FC 095: the owner alone edits the roles and erases orders), and each other role its own set', async () => {
    const [{ missing }] = await db.query<{ missing: number }>(
      "SELECT COUNT(*) AS missing FROM permissions p WHERE p.id NOT IN ('roles:manage', 'orders:retention') AND NOT EXISTS (SELECT 1 FROM role_permissions r WHERE r.role_id = 'admin' AND r.permission_id = p.id)"
    );
    expect(Number(missing)).toBe(0);
    const [{ editor }] = await db.query<{ editor: number }>(
      "SELECT COUNT(*) AS editor FROM role_permissions WHERE role_id = 'admin' AND permission_id = 'roles:manage'"
    );
    expect(Number(editor)).toBe(0);
    const holders = await db.query<{ role_id: string }>(
      "SELECT role_id FROM role_permissions WHERE permission_id = 'orders:retention'"
    );
    expect(holders.map((row) => row.role_id)).toEqual(['owner']);
    const customer = await db.query<{ permission_id: string }>(
      "SELECT permission_id FROM role_permissions WHERE role_id = 'customer'"
    );
    expect(customer.map((row) => row.permission_id)).toEqual(['account:self']);
  });

  it('stores only Argon2id password hashes (ck_users_hash)', async () => {
    await expect(
      db.query(
        "INSERT INTO users (id, email, password_hash, full_name) VALUES ('00000000-0000-4000-8000-0000000000aa', 'plain@example.test', 'secret', 'Plain')"
      )
    ).rejects.toThrow('CONSTRAINT `ck_users_hash`');
    await db.query(
      "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, 'buyer@example.test', ?, 'Comprador de prueba')",
      [USER, ARGON]
    );
  });

  it('links an order to its buyer and keeps the order when the user is deleted (T2.7)', async () => {
    const [order] = await db.query<{ id: number }>(
      'SELECT id FROM orders ORDER BY id LIMIT 1'
    );
    await db.query('UPDATE orders SET user_id = ? WHERE id = ?', [
      USER,
      order.id,
    ]);
    await db.query(
      "INSERT INTO user_roles (user_id, role_id) VALUES (?, 'customer')",
      [USER]
    );
    await db.query('DELETE FROM users WHERE id = ?', [USER]);
    const [kept] = await db.query<{ user_id: string | null }>(
      'SELECT user_id FROM orders WHERE id = ?',
      [order.id]
    );
    expect(kept.user_id).toBeNull();
    const [{ roles }] = await db.query<{ roles: number }>(
      'SELECT COUNT(*) AS roles FROM user_roles WHERE user_id = ?',
      [USER]
    );
    expect(Number(roles)).toBe(0);
  });

  it.each([
    [
      'an outbox payload that is not JSON (ck_outbox_events_payload)',
      "INSERT INTO outbox_events (event_type, payload) VALUES ('AUTH_2FA_EMAIL', 'not json')",
      'ck_outbox_events_payload',
    ],
    [
      'an outbox status outside its life cycle (ck_outbox_events_status)',
      "INSERT INTO outbox_events (event_type, payload, status) VALUES ('AUTH_2FA_EMAIL', '{}', 'LOST')",
      'ck_outbox_events_status',
    ],
  ])('rejects %s', async (_case, sql, constraint) => {
    await expect(db.query(sql)).rejects.toThrow(`CONSTRAINT \`${constraint}\``);
  });

  it('accepts only EMAIL and TOTP challenges (ck_two_factor_challenges_type)', async () => {
    const user = '00000000-0000-4000-8000-0000000000bb';
    await db.query(
      "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, 'challenge@example.test', ?, 'Reto')",
      [user, ARGON]
    );
    await expect(
      db.query(
        "INSERT INTO two_factor_challenges (id, user_id, challenge_type, code_hash, expires_at) VALUES (UUID(), ?, 'SMS', REPEAT('0', 64), UTC_TIMESTAMP())",
        [user]
      )
    ).rejects.toThrow('CONSTRAINT `ck_two_factor_challenges_type`');
  });
});

describe('identity repository on real SQL (identity.ts, FC 028 F0)', () => {
  const SECRET = Buffer.alloc(32, 3);
  const NOW = new Date();
  let userId = '';

  it('creates a buyer with the customer role once, and refuses the same e-mail again', async () => {
    const passwordHash = await hashPassword('correct horse battery staple');
    const user = { email: 'real@example.test', passwordHash, fullName: 'Real' };
    expect(await createCustomer(db, user)).toBe(true);
    expect(await createCustomer(db, user)).toBe(false);
    const found = await findUserByEmail(db, 'real@example.test');
    userId = String(found?.id);
    expect(await capabilitiesOf(db, userId)).toEqual({
      roles: ['customer'],
      permissions: ['account:self'],
      totpEnabled: false,
    });
  });

  it('gives an admin the union of every permission through the joins', async () => {
    await db.query(
      "INSERT INTO user_roles (user_id, role_id) VALUES (?, 'admin')",
      [userId]
    );
    const { roles, permissions } = await capabilitiesOf(db, userId);
    expect(roles).toEqual(['admin', 'customer']);
    expect(permissions).toEqual([
      'account:self',
      'audit:read',
      'campaigns:read',
      'campaigns:write',
      'catalog:write',
      'crm:read',
      'crm:write',
      'inventory:read',
      'inventory:write',
      'invoices:read',
      'invoices:request',
      'invoices:upload',
      'locations:manage',
      'mail:templates',
      'orders:manage',
      'orders:read',
      'pos:sell',
      'pos:shift',
      'pos:supervisor',
      'pricing:read',
      'pricing:write',
      'returns:confirm',
      'returns:override_cancelled_card',
      'returns:prepare',
      'returns:view',
      'reviews:moderate',
      'sellers:manage',
      'shipping:manage',
      'users:manage',
    ]);
    await db.query(
      "DELETE FROM user_roles WHERE user_id = ? AND role_id = 'admin'",
      [userId]
    );
  });

  it('spends a challenge after its attempts, and forgets an expired one', async () => {
    const id = await openChallenge(db, SECRET, userId, NOW);
    expect(await liveChallenge(db, id, NOW)).toEqual({
      id,
      userId,
      type: 'TOTP',
      codeHash: codeHash(SECRET, id),
      attempts: 0,
    });
    for (let i = 0; i < 5; i++) await failChallenge(db, id);
    expect(await liveChallenge(db, id, NOW)).toBeNull();
    const later = await openChallenge(db, SECRET, userId, NOW);
    expect(
      await liveChallenge(db, later, new Date(NOW.getTime() + 6 * 60_000))
    ).toBeNull();
  });

  it('enables TOTP with 8 backup codes and spends each code exactly once', async () => {
    await savePendingTotp(db, userId, 'v1:aaaa:bbbb:cccc');
    await savePendingTotp(db, userId, 'v1:dddd:eeee:ffff');
    expect(await totpOf(db, userId)).toEqual({
      encrypted: 'v1:dddd:eeee:ffff',
      enabled: false,
    });
    const codes = ['11111111', '22222222'];
    await db.transaction((tx) =>
      enableTotp(
        tx,
        userId,
        codes.map((c) => codeHash(SECRET, c))
      )
    );
    expect((await totpOf(db, userId))?.enabled).toBe(true);
    expect(
      await useBackupCode(db, userId, codeHash(SECRET, '11111111'), NOW)
    ).toBe(true);
    expect(
      await useBackupCode(db, userId, codeHash(SECRET, '11111111'), NOW)
    ).toBe(false);
    expect(
      await useBackupCode(db, userId, codeHash(SECRET, '99999999'), NOW)
    ).toBe(false);
  });

  it('opens a session that finds its user, and closes it', async () => {
    const challengeId = await openChallenge(db, SECRET, userId, NOW);
    const { token, maxAgeSeconds } = await db.transaction((tx) =>
      openSession(tx, {
        challengeId,
        userId,
        privileged: false,
        ip: '203.0.113.7',
        userAgent: 'suite',
        now: NOW,
      })
    );
    expect(maxAgeSeconds).toBe(28_800);
    expect(await liveChallenge(db, challengeId, NOW)).toBeNull();
    const user = await sessionUser(db, token, NOW);
    expect(user).toMatchObject({
      userId,
      email: 'real@example.test',
      totpEnabled: true,
    });
    expect(await sessionUser(db, newToken(), NOW)).toBeNull();
    expect(
      await sessionUser(db, token, new Date(NOW.getTime() + 9 * 3_600_000))
    ).toBeNull();
    await closeSession(db, String(user?.sessionId));
    expect(await sessionUser(db, token, NOW)).toBeNull();
  });
});

describe('order reads and audit trail on real SQL (orderReads.ts, audit.ts, FC 028 F1)', () => {
  let owner = '';
  let paid = '';

  it('lists a buyer’s orders by user_id and shows one with its lines and payment events', async () => {
    const passwordHash = await hashPassword('orders suite passphrase');
    await createCustomer(db, {
      email: 'orders@example.test',
      passwordHash,
      fullName: 'Orders',
    });
    owner = String((await findUserByEmail(db, 'orders@example.test'))?.id);
    const [row] = await db.query<{ order_number: string }>(
      'SELECT order_number FROM orders WHERE status_id = 2 ORDER BY id LIMIT 1'
    );
    paid = row.order_number;
    await db.query('UPDATE orders SET user_id = ? WHERE order_number = ?', [
      owner,
      paid,
    ]);
    const mine = await listOrders(
      db,
      { userId: owner },
      { limit: 20, cursor: null }
    );
    expect(mine.items).toHaveLength(1);
    expect(mine.hasMore).toBe(false);
    expect(mine.items.map((item) => item.orderNumber)).toEqual([paid]);
    const found = await findOrder(db, paid);
    expect(found?.order).toMatchObject({
      discountMxnCents: 0,
      couponCode: null,
    });
    expect(found?.ownerId).toBe(owner);
    expect(found?.order).toMatchObject({ status: 'PAID', method: 'CARD' });
    expect(found?.order.lines).toEqual([
      expect.objectContaining({ sku: 'ITEST-PACK', quantity: 1 }),
    ]);
    expect(found?.order.paymentEvents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          processor: 'STRIPE',
          resultingStatus: 'PAID',
        }),
      ])
    );
    expect(await findOrder(db, 'YEK-2026-NOPE0000')).toBeNull();
  });

  it('lists every order for the panel, or those of one status', async () => {
    const all = await listOrders(
      db,
      { locationIds: [WEB], status: null, includeBlocked: false },
      { limit: 50, cursor: null }
    );
    const onlyPaid = await listOrders(
      db,
      { locationIds: [WEB], status: 'PAID', includeBlocked: false },
      { limit: 50, cursor: null }
    );
    expect(all.hasMore).toBe(false);
    expect(onlyPaid.items.length).toBeGreaterThanOrEqual(1);
    expect(all.items.length).toBeGreaterThan(onlyPaid.items.length);
    expect(new Set(onlyPaid.items.map((item) => item.status))).toEqual(
      new Set(['PAID'])
    );
    // One row a page walks the very same rows, newest first, with no gap and no repeat.
    const oneByOne = await walk<
      (typeof all.items)[number],
      { t: string; i: number }
    >((cursor) =>
      listOrders(
        db,
        { locationIds: [WEB], status: null, includeBlocked: false },
        { limit: 1, cursor }
      )
    );
    expect(oneByOne.map((item) => item.orderNumber)).toEqual(
      all.items.map((item) => item.orderNumber)
    );
  });

  it('FC 105 F2 · searches orders on real SQL: number, SKU by EXISTS, date and words of a status or method, and the buyer kept encrypted', async () => {
    const numbers = (page: Awaited<ReturnType<typeof listOrders>>) =>
      page.items.map((item) => item.orderNumber);
    const mine = async (q: string, lang?: 'es-MX' | 'en') =>
      numbers(
        await listOrders(
          db,
          { userId: owner },
          { limit: 20, cursor: null },
          orderSearchOf(q, lang, null)
        )
      );
    const [{ created_at: createdAt }] = await db.query<{ created_at: Date }>(
      'SELECT created_at FROM orders WHERE order_number = ?',
      [paid]
    );
    // The store shows its dates in Mexico City, six hours behind UTC all year.
    const local = new Date(new Date(createdAt).getTime() - 6 * 3_600_000);
    const two = (value: number) => String(value).padStart(2, '0');
    const day = local.getUTCDate();
    const year = local.getUTCFullYear();
    const month = local.getUTCMonth();
    const SHORT_ES = 'ene feb mar abr may jun jul ago sep oct nov dic'.split(
      ' '
    );
    expect(await mine(paid.slice(-6))).toEqual([paid]);
    // The number is kept in ascii_bin; the search still finds it typed in lowercase.
    expect(await mine(paid.toLowerCase())).toEqual([paid]);
    expect(await mine('itest-pack')).toEqual([paid]);
    expect(await mine('ITEST_PACK')).toEqual([]);
    expect(await mine(`${two(day)}/${two(month + 1)}/${year}`)).toEqual([paid]);
    expect(await mine(`${day} ${SHORT_ES[month]} ${year}`)).toEqual([paid]);
    expect(await mine('pagado', 'es-MX')).toEqual([paid]);
    expect(await mine('pagado', 'en')).toEqual([]);
    expect(await mine('tarjeta', 'es-MX')).toEqual([paid]);

    const panel = async (q: string) =>
      listOrders(
        db,
        { locationIds: [WEB], status: null, includeBlocked: false },
        { limit: 50, cursor: null },
        orderSearchOf(q, undefined, payments.checkout)
      );
    const flores = await panel('FLORES');
    expect(numbers(flores)).toContain(paid);
    expect(flores).toMatchObject({ truncated: false });
    expect(numbers(await panel('ana@example.com'))).toContain(paid);
    expect(numbers(await panel('Orders'))).toEqual([paid]);
    expect(numbers(await panel(paid.toLowerCase()))).toEqual([paid]);
    expect((await panel('zzz-nadie')).items).toEqual([]);
  });

  it('writes the audit trail as valid JSON, and keeps it and the order when the user is gone (ON DELETE SET NULL)', async () => {
    const request = {
      user: { userId: owner },
      routeOptions: { url: '/v1/admin/orders/:order_number' },
      method: 'GET',
      params: { order_number: paid },
      query: { q: 'ana@example.com' },
      ip: '203.0.113.7',
      log: { error: () => undefined, warn: () => undefined },
    } as unknown as FastifyRequest;
    await auditTrail(db).call(undefined as never, request, {
      statusCode: 200,
    } as FastifyReply);
    const [entry] = await db.query<{ id: number; after_state: string }>(
      'SELECT id, after_state FROM audit_log WHERE user_id = ? AND entity_id = ?',
      [owner, paid]
    );
    expect(JSON.parse(entry.after_state)).toEqual({
      query: { q: '[redacted]' },
      status: 200,
    });
    // Removing the account keeps its trail and its purchase, both unlinked (T2.7).
    await db.query('DELETE FROM users WHERE id = ?', [owner]);
    const [kept] = await db.query<{ user_id: string | null }>(
      'SELECT user_id FROM audit_log WHERE id = ?',
      [entry.id]
    );
    expect(kept.user_id).toBeNull();
    expect((await findOrder(db, paid))?.ownerId).toBeNull();
  });
});

describe('mailed code and outbox on real SQL (identity.ts, outbox.ts, outboxDispatcher.ts, FC 028 F1)', () => {
  const SECRET = Buffer.alloc(32, 5);
  const KEY = Buffer.alloc(32, 6);
  const NOW = new Date();
  let userId = '';

  it('opens an EMAIL challenge and its mail in one transaction, then passes it on to TOTP', async () => {
    const passwordHash = await hashPassword('outbox suite passphrase');
    await createCustomer(db, {
      email: 'outbox@example.test',
      passwordHash,
      fullName: 'Outbox',
    });
    userId = String((await findUserByEmail(db, 'outbox@example.test'))?.id);
    const challengeId = await db.transaction(async (tx) => {
      const id = await openChallenge(tx, SECRET, userId, NOW, '482913');
      await enqueueMail(tx, {
        type: 'SIGN_IN_CODE',
        userId,
        challengeId: id,
        code: encryptTotpSecret(KEY, id, Buffer.from('482913')),
      });
      return id;
    });
    expect(await liveChallenge(db, challengeId, NOW)).toMatchObject({
      type: 'EMAIL',
      codeHash: codeHash(SECRET, '482913'),
    });
    await markEmailVerified(db, userId, NOW);
    await markEmailVerified(db, userId, new Date(NOW.getTime() + 60_000));
    const [user] = await db.query<{ email_verified_at: Date }>(
      'SELECT email_verified_at FROM users WHERE id = ?',
      [userId]
    );
    expect(
      Math.abs(user.email_verified_at.getTime() - NOW.getTime())
    ).toBeLessThan(1000);
    await passEmailChallenge(db, SECRET, challengeId);
    expect(await liveChallenge(db, challengeId, NOW)).toMatchObject({
      type: 'TOTP',
      codeHash: codeHash(SECRET, challengeId),
    });
  });

  it('rolls the challenge back when its mail cannot be queued (T2.4b)', async () => {
    const before = await db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM two_factor_challenges WHERE user_id = ?',
      [userId]
    );
    await expect(
      db.transaction(async (tx) => {
        await openChallenge(tx, SECRET, userId, NOW, '111111');
        await tx.query(
          'INSERT INTO outbox_events (event_type, payload) VALUES (?, ?)',
          ['SIGN_IN_CODE', 'not json']
        );
      })
    ).rejects.toThrow('ck_outbox_events_payload');
    const after = await db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM two_factor_challenges WHERE user_id = ?',
      [userId]
    );
    expect(Number(after[0].n)).toBe(Number(before[0].n));
  });

  it('sends each due message once and records SENT, or the retry and its backoff', async () => {
    await db.transaction((tx) =>
      enqueueMail(tx, { type: 'TOTP_ENABLED', userId })
    );
    const sent: string[] = [];
    let fail = false;
    const outbox = createOutboxDispatcher({
      db,
      totpKey: KEY,
      authSecret: KEY,
      apiUrl: 'https://apiv1.yekora.mx',
      piiKey: null,
      siteUrl: 'https://yekora.mx',
      send: async (message) => {
        if (fail) throw new Error('smtp down');
        sent.push(`${message.to} ${message.subject}`);
      },
      now: () => new Date(Date.now() + 1000),
      log: { error: () => undefined, warn: () => undefined },
      wait: async () => undefined,
    });
    outbox.kick();
    await outbox.drain();
    expect(sent).toEqual([
      'outbox@example.test Tu código de acceso a YĒKORA',
      'outbox@example.test Activaste la verificación en dos pasos en YĒKORA',
    ]);
    const statuses = await db.query<{ status: string; sent_at: Date | null }>(
      "SELECT status, sent_at FROM outbox_events WHERE payload LIKE CONCAT('%', ?, '%') ORDER BY id",
      [userId]
    );
    expect(statuses.map((s) => s.status)).toEqual(['SENT', 'SENT']);
    expect(statuses.every((s) => s.sent_at !== null)).toBe(true);

    fail = true;
    await db.transaction((tx) =>
      enqueueMail(tx, { type: 'TOTP_ENABLED', userId })
    );
    outbox.kick();
    await outbox.drain();
    const [retry] = await db.query<{
      status: string;
      retry_count: number;
      error_message: string;
    }>(
      "SELECT status, retry_count, error_message FROM outbox_events WHERE status <> 'SENT' AND payload LIKE CONCAT('%', ?, '%')",
      [userId]
    );
    expect(retry).toMatchObject({
      status: 'PENDING',
      retry_count: 1,
      error_message: 'smtp down',
    });
  });

  it('sends the order mails queued by the checkout, the webhook and the expiry from real SQL, opening the buyer’s data only to send (FC 066 T2.2, T2.4)', async () => {
    // An order the suite already made, plus the confirmations queued by its own settlements.
    const [order] = await db.query<{ id: number }>(
      'SELECT id FROM orders ORDER BY id LIMIT 1'
    );
    await db.transaction((tx) =>
      enqueueMail(tx, { type: 'ORDER_CONFIRMED', orderId: order.id })
    );
    const sent: { to: string; subject: string; text: string; html?: string }[] =
      [];
    const outbox = createOutboxDispatcher({
      db,
      totpKey: KEY,
      authSecret: KEY,
      apiUrl: 'https://apiv1.yekora.mx',
      piiKey: Buffer.alloc(32, 9),
      siteUrl: 'https://yekora.mx',
      send: async (message) => {
        sent.push(message);
      },
      // An hour ahead, so the retries the previous test left are due too.
      now: () => new Date(Date.now() + 3_600_000),
      log: { error: () => undefined, warn: () => undefined },
      wait: async () => undefined,
    });
    outbox.kick();
    await outbox.drain();
    const orderMails = sent.filter((message) =>
      /pedido/i.test(message.subject)
    );
    expect(orderMails.length).toBeGreaterThan(0);
    for (const message of orderMails) {
      expect(message.to).toBe('ana@example.com');
      expect(message.text).toContain('YEK-');
      expect(message.text).toContain('MXN');
      expect(message.html).toContain('https://yekora.mx/brand/email/logo.png');
    }
    const [left] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM outbox_events WHERE event_type LIKE 'ORDER\\_%' AND status <> 'SENT'"
    );
    expect(Number(left.n)).toBe(0);
  });
});

describe('anti-bot nonces and trusted devices of migration 005 (FC 028 Enmienda 1, T2.10)', () => {
  const hash = (letter: string) => letter.repeat(64);
  const later = new Date(Date.now() + 5 * 60_000);

  it('spends a challenge nonce once: the primary key refuses the replay (T2.8b)', async () => {
    await db.query(
      'INSERT INTO auth_challenge_nonces (nonce_hash, expires_at) VALUES (?, ?)',
      [hash('a'), later]
    );
    await expect(
      db.query(
        'INSERT INTO auth_challenge_nonces (nonce_hash, expires_at) VALUES (?, ?)',
        [hash('a'), later]
      )
    ).rejects.toThrow('Duplicate entry');
    const [key] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'auth_challenge_nonces' AND INDEX_NAME = 'idx_expires' AND COLUMN_NAME = 'expires_at'"
    );
    expect(Number(key.n)).toBe(1);
  });

  it('keeps one row per device token, and drops a user’s devices with the user (CASCADE)', async () => {
    const passwordHash = await hashPassword('trusted devices passphrase');
    await createCustomer(db, {
      email: 'devices@example.test',
      passwordHash,
      fullName: 'Devices',
    });
    const userId = String(
      (await findUserByEmail(db, 'devices@example.test'))?.id
    );
    await db.query(
      'INSERT INTO user_trusted_devices (user_id, device_token_hash, expires_at) VALUES (?, ?, ?)',
      [userId, hash('b'), later]
    );
    await expect(
      db.query(
        'INSERT INTO user_trusted_devices (user_id, device_token_hash, expires_at) VALUES (?, ?, ?)',
        [userId, hash('b'), later]
      )
    ).rejects.toThrow('Duplicate entry');
    await expect(
      db.query(
        'INSERT INTO user_trusted_devices (user_id, device_token_hash, expires_at) VALUES (?, ?, ?)',
        [userId, 'short', later]
      )
    ).rejects.toThrow('ck_user_trusted_devices_hash');
    await db.query('DELETE FROM users WHERE id = ?', [userId]);
    const [left] = await db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM user_trusted_devices WHERE user_id = ?',
      [userId]
    );
    expect(Number(left.n)).toBe(0);
  });
});

describe('unified catalog, media and idempotency of migration 006 (FC 029 F0)', () => {
  /** How many rows a query counts. */
  const count = async (sql: string, params: unknown[] = []) =>
    Number((await db.query<{ n: number }>(sql, params))[0].n);
  const sha = (letter: string) => letter.repeat(64);

  it('retires product_images (T0.2, T2.1d)', async () => {
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_images'"
      )
    ).toBe(0);
  });

  it('keys every catalog relation with INT UNSIGNED, like products.id (T2.1a)', async () => {
    const columns = await db.query<{ column_type: string }>(
      "SELECT COLUMN_TYPE AS column_type FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.COLUMNS c ON c.TABLE_SCHEMA = k.TABLE_SCHEMA AND c.TABLE_NAME = k.TABLE_NAME AND c.COLUMN_NAME = k.COLUMN_NAME WHERE k.TABLE_SCHEMA = DATABASE() AND k.REFERENCED_TABLE_NAME IN ('products', 'brands', 'product_facet_groups', 'product_facet_values')"
    );
    // product_facet_links (2), product_facet_values, product_media and products.brand_id.
    expect(columns.length).toBeGreaterThanOrEqual(5);
    expect(new Set(columns.map((c) => c.column_type))).toEqual(
      new Set(['int(10) unsigned'])
    );
  });

  it('has no level: neither its table, nor its reference, nor the group «Nivel», nor the system flag (FC 048 T2.1)', async () => {
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'experience_levels'"
      )
    ).toBe(0);
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND ((TABLE_NAME = 'products' AND COLUMN_NAME = 'experience_level_id') OR (TABLE_NAME = 'product_facet_groups' AND COLUMN_NAME = 'is_system'))"
      )
    ).toBe(0);
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM product_facet_groups WHERE code = 'nivel'"
      )
    ).toBe(0);
    // Any group can be retired now: no CHECK locks one.
    await db.query(
      "INSERT INTO product_facet_groups (code, name_es, name_en, is_active) VALUES ('itest-libre', 'Libre', 'Free', 1)"
    );
    await db.query(
      "UPDATE product_facet_groups SET is_active = 0 WHERE code = 'itest-libre'"
    );
  });

  it('links a facet only to an existing product and value, and drops the link with either (T2.1c)', async () => {
    const [{ id: productId }] = await db.query<{ id: number }>(
      "SELECT id FROM products WHERE sku = 'ITEST-PACK'"
    );
    await db.query(
      "INSERT INTO product_facet_groups (code, name_es, name_en) VALUES ('itest-base', 'Base', 'Base')"
    );
    await db.query(
      "INSERT INTO product_facet_values (group_id, code, value_es, value_en) SELECT id, 'uno', 'Uno', 'One' FROM product_facet_groups WHERE code = 'itest-base'"
    );
    const [{ id: valueId }] = await db.query<{ id: number }>(
      "SELECT v.id FROM product_facet_values v JOIN product_facet_groups g ON g.id = v.group_id WHERE g.code = 'itest-base' AND v.code = 'uno'"
    );
    await db.query(
      'INSERT IGNORE INTO product_facet_links (product_id, value_id) VALUES (?, ?)',
      [productId, valueId]
    );
    await expect(
      db.query(
        'INSERT INTO product_facet_links (product_id, value_id) VALUES (?, ?)',
        [999_999, valueId]
      )
    ).rejects.toThrow('fk_facet_link_prod');
    await expect(
      db.query(
        'INSERT INTO product_facet_links (product_id, value_id) VALUES (?, ?)',
        [productId, 999_999]
      )
    ).rejects.toThrow('fk_facet_link_val');
    // Read the ids back by code instead of INSERT … RETURNING, which needs MariaDB 10.5+
    // (the local XAMPP engine is 10.4; CI and production run 11.8).
    await db.query(
      "INSERT INTO product_facet_groups (code, name_es, name_en) VALUES ('itest', 'Prueba', 'Test')"
    );
    const [{ id: groupId }] = await db.query<{ id: number }>(
      "SELECT id FROM product_facet_groups WHERE code = 'itest'"
    );
    await db.query(
      "INSERT INTO product_facet_values (group_id, code, value_es, value_en) VALUES (?, 'uno', 'Uno', 'One')",
      [groupId]
    );
    const [{ id: tempValue }] = await db.query<{ id: number }>(
      "SELECT id FROM product_facet_values WHERE group_id = ? AND code = 'uno'",
      [groupId]
    );
    await db.query(
      'INSERT INTO product_facet_links (product_id, value_id) VALUES (?, ?)',
      [productId, tempValue]
    );
    await db.query('DELETE FROM product_facet_groups WHERE id = ?', [groupId]);
    expect(
      await count(
        'SELECT COUNT(*) AS n FROM product_facet_links WHERE value_id = ?',
        [tempValue]
      )
    ).toBe(0);
  });

  it('stores each blob once by its SHA-256, only WebP, JPEG or PNG up to 2 MB, and keeps a blob in use (T2.2a, T2.2b)', async () => {
    const insert = (hash: string, mime: string, bytes: Buffer) =>
      db.query(
        'INSERT INTO media_blobs (sha256, mime_type, width, height, size_bytes, media_data) VALUES (?, ?, 300, 300, ?, ?)',
        [hash, mime, bytes.length, bytes]
      );
    await insert(sha('a'), 'image/webp', Buffer.from('webp'));
    await expect(
      insert(sha('a'), 'image/webp', Buffer.from('webp'))
    ).rejects.toThrow('Duplicate entry');
    await expect(
      insert(sha('b'), 'image/svg+xml', Buffer.from('<svg/>'))
    ).rejects.toThrow('ck_media_blobs_mime');
    await expect(
      insert(sha('c'), 'image/png', Buffer.alloc(2_097_153))
    ).rejects.toThrow('ck_media_blobs_size');
    await expect(
      insert('NOT-A-DIGEST'.padEnd(64, 'x'), 'image/png', Buffer.from('png'))
    ).rejects.toThrow('ck_media_blobs_sha256');
    const [{ id: productId }] = await db.query<{ id: number }>(
      "SELECT id FROM products WHERE sku = 'ITEST-PACK'"
    );
    await db.query(
      'INSERT INTO product_media (product_id, media_sha256, is_primary) VALUES (?, ?, 1)',
      [productId, sha('a')]
    );
    await expect(
      db.query('DELETE FROM media_blobs WHERE sha256 = ?', [sha('a')])
    ).rejects.toThrow('fk_media_blob');
  });

  it('keeps the two other versions of a photo, nullable, and each blob while a version uses it (FC 117 F0, migration 037)', async () => {
    const [{ id: productId }] = await db.query<{ id: number }>(
      "SELECT id FROM products WHERE sku = 'ITEST-PACK'"
    );
    for (const [hash, side] of [
      [sha('7'), 800],
      [sha('3'), 300],
      [sha('2'), 2000],
    ] as const) {
      await db.query(
        'INSERT INTO media_blobs (sha256, mime_type, width, height, size_bytes, media_data) VALUES (?, ?, ?, ?, 4, ?)',
        [hash, 'image/webp', side, side, Buffer.from('webp')]
      );
    }
    // A photo from before 037 has neither version, and that is valid.
    const [{ count: before }] = await db.query<{ count: number }>(
      'SELECT COUNT(*) AS count FROM product_media WHERE thumb_sha256 IS NOT NULL OR zoom_sha256 IS NOT NULL'
    );
    expect(Number(before)).toBe(0);
    await db.query(
      'INSERT INTO product_media (product_id, media_sha256, thumb_sha256, zoom_sha256, sort_order, is_primary) VALUES (?, ?, ?, ?, 7, 0)',
      [productId, sha('7'), sha('3'), sha('2')]
    );
    await expect(
      db.query(
        'INSERT INTO product_media (product_id, media_sha256, thumb_sha256, sort_order, is_primary) VALUES (?, ?, ?, 8, 0)',
        [productId, sha('7'), sha('9')]
      )
    ).rejects.toThrow('fk_media_thumb');
    await expect(
      db.query('DELETE FROM media_blobs WHERE sha256 = ?', [sha('3')])
    ).rejects.toThrow('fk_media_thumb');
    await expect(
      db.query('DELETE FROM media_blobs WHERE sha256 = ?', [sha('2')])
    ).rejects.toThrow('fk_media_zoom');
    // Once no photo uses them, the versions go like any blob; the next tests read this gallery.
    await db.query(
      'DELETE FROM product_media WHERE product_id = ? AND sort_order = 7',
      [productId]
    );
    await db.query('DELETE FROM media_blobs WHERE sha256 IN (?, ?, ?)', [
      sha('7'),
      sha('3'),
      sha('2'),
    ]);
  });

  it('keeps one idempotency row per key, for an existing user', async () => {
    await expect(
      db.query(
        "INSERT INTO idempotency_keys (key_hash, user_id, route, request_hash, response_status, response_headers, response_body, expires_at) VALUES (?, 'u-nobody', '/v1/admin/catalog/products', ?, 201, '{}', '{}', NOW())",
        [sha('d'), sha('e')]
      )
    ).rejects.toThrow('fk_idemp_user');
  });
});

describe('catalog backoffice on real SQL (FC 029 F1 and F2a)', () => {
  const sha = (letter: string) => letter.repeat(64);

  /** A PNG header of a canonical size, enough for the probe and the CHECKs of migration 006. */
  function png(width: number, height: number): Buffer {
    const bytes = Buffer.alloc(64);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
    bytes.writeUInt32BE(13, 8);
    bytes.write('IHDR', 12, 'latin1');
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    return bytes;
  }

  it('reads the active gallery of a product, primary first, and a blob by its digest (F1)', async () => {
    const [{ id: productId }] = await db.query<{ id: number }>(
      "SELECT id FROM products WHERE sku = 'ITEST-PACK'"
    );
    for (const letter of ['b', 'c']) {
      await db.query(
        'INSERT INTO media_blobs (sha256, mime_type, width, height, size_bytes, media_data) VALUES (?, ?, 300, 300, 4, ?)',
        [sha(letter), 'image/png', Buffer.from(letter.repeat(4))]
      );
    }
    await db.query(
      "INSERT INTO product_media (product_id, media_sha256, alt_text_es, sort_order, is_primary, is_active) VALUES (?, ?, 'Lado', 1, 0, 1), (?, ?, NULL, 2, 0, 0)",
      [productId, sha('b'), productId, sha('c')]
    );
    const gallery = await findProductMedia(db, 'itest-pack');
    expect(gallery.map((image) => image.sha256)).toEqual([sha('a'), sha('b')]);
    expect(gallery[1]).toMatchObject({
      alt_text_es: 'Lado',
      alt_text_en: null,
    });
    await expect(readMedia(db, sha('b'))).resolves.toEqual({
      mimeType: 'image/png',
      data: Buffer.from('bbbb'),
    });
    await expect(readMedia(db, sha('9'))).resolves.toBeNull();
  });

  it('uploads once per key: stores the blob, its idempotency row and its audit entry together (F2a)', async () => {
    const passwordHash = await hashPassword('catalog suite passphrase');
    await createCustomer(db, {
      email: 'catalog@example.test',
      passwordHash,
      fullName: 'Catalog',
    });
    const userId = String(
      (await findUserByEmail(db, 'catalog@example.test'))?.id
    );
    const image = png(600, 600);
    const verdict = inspectMedia(image, 'image/png');
    if (verdict.code !== 'MEDIA_ACCEPTED') throw new Error(verdict.code);
    const request = {
      userId,
      key: 'itest-upload-1',
      route: 'POST /v1/admin/catalog/media',
      requestHash: sha('1'),
      now: NOW,
    };
    const upload = () =>
      runIdempotent(db, request, async (tx) => {
        const created = await storeMedia(tx, image, verdict);
        await recordAudit(tx, {
          userId,
          action: 'POST /v1/admin/catalog/media',
          entityType: 'media',
          entityId: verdict.sha256,
          before: null,
          after: { created },
          ip: '127.0.0.1',
        });
        return { status: 201, body: { sha256: verdict.sha256, created } };
      });
    await expect(upload()).resolves.toMatchObject({
      code: 'IDEMP_FIRST_EXECUTION',
      answer: { status: 201, body: { created: true } },
    });
    await expect(upload()).resolves.toMatchObject({
      code: 'IDEMP_REPLAY_SUCCESS',
      answer: { status: 201, body: { sha256: verdict.sha256, created: true } },
    });
    await expect(
      runIdempotent(db, { ...request, requestHash: sha('2') }, async () => ({
        status: 201,
        body: {},
      }))
    ).resolves.toEqual({ code: 'IDEMP_PAYLOAD_MISMATCH' });
    const counts = await db.query<{
      blobs: number;
      idem: number;
      audit: number;
    }>(
      "SELECT (SELECT COUNT(*) FROM media_blobs WHERE sha256 = ?) AS blobs, (SELECT COUNT(*) FROM idempotency_keys WHERE user_id = ?) AS idem, (SELECT COUNT(*) FROM audit_log WHERE entity_type = 'media' AND entity_id = ?) AS audit",
      [verdict.sha256, userId, verdict.sha256]
    );
    expect(Object.values(counts[0]).map(Number)).toEqual([1, 1, 1]);
    // A crashed mutation leaves neither its blob nor its key (one transaction, T2.3a).
    await expect(
      runIdempotent(
        db,
        { ...request, key: 'itest-upload-2', requestHash: sha('3') },
        async (tx) => {
          await storeMedia(tx, png(300, 300), {
            ...verdict,
            sha256: sha('7'),
          });
          throw new Error('crash after the insert');
        }
      )
    ).rejects.toThrow('crash after the insert');
    const [left] = await db.query<{ n: number }>(
      'SELECT (SELECT COUNT(*) FROM media_blobs WHERE sha256 = ?) + (SELECT COUNT(*) FROM idempotency_keys WHERE user_id = ? AND route = ? AND request_hash = ?) AS n',
      [sha('7'), userId, request.route, sha('3')]
    );
    expect(Number(left.n)).toBe(0);
  });
});

describe('brands and facets on real SQL (FC 029 F2b)', () => {
  it('creates, edits and retires a brand; a taken slug is a duplicate key', async () => {
    const created = await db.transaction((tx) =>
      createBrand(tx, {
        slug: 'itest-cumbre',
        name: 'Cumbre',
        website: 'https://cumbre.example',
      })
    );
    expect(created.after).toMatchObject({
      slug: 'itest-cumbre',
      isActive: true,
    });
    const id = created.after.id;
    await expect(
      db.transaction((tx) =>
        updateBrand(tx, id, { name: 'Cumbre MX', isActive: false })
      )
    ).resolves.toMatchObject({
      before: { name: 'Cumbre' },
      after: { name: 'Cumbre MX', isActive: false },
    });
    expect((await listBrands(db)).find((b) => b.id === id)).toMatchObject({
      isActive: false,
      website: 'https://cumbre.example',
    });
    await expect(
      db.transaction((tx) =>
        createBrand(tx, { slug: 'itest-cumbre', name: 'Otra', website: null })
      )
    ).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
    await expect(
      db.transaction((tx) => updateBrand(tx, 999_999, { name: 'X' }))
    ).resolves.toBe('CAT_NOT_FOUND');
  });

  it('creates a group with values, edits them and retires the group: no group is locked (FC 048)', async () => {
    const group = await db.transaction((tx) =>
      createFacetGroup(tx, {
        code: 'itest-material',
        nameEs: 'Material',
        nameEn: 'Material',
        isRequired: false,
        isOrdered: true,
        isFilterable: true,
        showOnLanding: false,
        sortOrder: 7,
        role: 'descriptive',
        requiresDocument: false,
      })
    );
    if (typeof group === 'string') throw new Error(group);
    const groupId = group.after.id;
    const added = await db.transaction((tx) =>
      createFacetValue(tx, groupId, {
        code: 'nylon',
        valueEs: 'Nailon',
        valueEn: 'Nylon',
        sortOrder: 1,
      })
    );
    if (typeof added === 'string') throw new Error(added);
    await expect(
      db.transaction((tx) =>
        updateFacetValue(tx, added.after.id, { valueEn: 'Nylon 6' })
      )
    ).resolves.toMatchObject({ after: { valueEn: 'Nylon 6' } });
    await expect(
      db.transaction((tx) => updateFacetGroup(tx, groupId, { isActive: false }))
    ).resolves.toMatchObject({ after: { isActive: false, isOrdered: true } });
    const listed = (await listFacets(db)).find((g) => g.id === groupId);
    expect(listed).toMatchObject({
      isActive: false,
      values: [{ code: 'nylon' }],
    });
  });
});

describe('products of the backoffice on real SQL (FC 029 F2b2)', () => {
  const sha = (letter: string) => letter.repeat(64);
  const fields = {
    nameEs: 'Arnés',
    nameEn: 'Harness',
    descriptionEs: 'Ligero.',
    descriptionEn: 'Light.',
    priceMxnCents: 210000,
    stock: 3,
    discipline: 'escalada',
    brandId: null,
    shippingClass: 'estandar',
    weightGrams: 400,
    lengthMm: 300,
    widthMm: 200,
    heightMm: 100,
    allowsReturn: true,
    productTypeId: null,
    facetEvidences: [],
    barcode: null,
  };
  it('creates a product with its property values, replaces them, and retires it (T2.6, T2.3c)', async () => {
    const actor = await anyUserId();
    const material = await db.transaction((tx) =>
      createFacetGroup(tx, {
        code: 'itest-tela',
        nameEs: 'Tela',
        nameEn: 'Fabric',
        isRequired: false,
        isOrdered: false,
        isFilterable: true,
        showOnLanding: false,
        sortOrder: 9,
        role: 'descriptive',
        requiresDocument: false,
      })
    );
    if (typeof material === 'string') throw new Error(material);
    const nylon = await db.transaction((tx) =>
      createFacetValue(tx, material.after.id, {
        code: 'nylon',
        valueEs: 'Nailon',
        valueEn: 'Nylon',
        sortOrder: 0,
      })
    );
    if (typeof nylon === 'string') throw new Error(nylon);
    const created = await db.transaction((tx) =>
      createProduct(
        tx,
        {
          ...fields,
          sku: 'ITEST-ARNES',
          slug: 'itest-arnes',
          facetValueIds: [nylon.after.id],
          images: [
            {
              thumbSha256: null,
              zoomSha256: null,
              sha256: sha('a'),
              altEs: 'Frente',
              altEn: null,
            },
            {
              thumbSha256: null,
              zoomSha256: null,
              sha256: sha('b'),
              altEs: null,
              altEn: null,
            },
          ],
        },
        actor
      )
    );
    if (typeof created === 'string') throw new Error(created);
    const id = created.after.id;
    expect(created.after).toMatchObject({
      discipline: 'escalada',
      shippingClass: 'estandar',
      facetValueIds: [nylon.after.id],
      gallery: [
        { sha256: sha('a'), isPrimary: true, sortOrder: 0, altEs: 'Frente' },
        { sha256: sha('b'), isPrimary: false, sortOrder: 1 },
      ],
    });

    // A photo never uploaded refuses the whole creation: no product, no link, no media (FC 049).
    await expect(
      db.transaction((tx) =>
        createProduct(
          tx,
          {
            ...fields,
            sku: 'ITEST-SINFOTO',
            slug: 'itest-sinfoto',
            facetValueIds: [],
            images: [
              {
                thumbSha256: null,
                zoomSha256: null,
                sha256: sha('a'),
                altEs: null,
                altEn: null,
              },
              {
                thumbSha256: null,
                zoomSha256: null,
                sha256: sha('e'),
                altEs: null,
                altEn: null,
              },
            ],
          },
          actor
        )
      )
    ).resolves.toBe('CAT_REFERENCE_INVALID');
    await expect(
      db.query("SELECT id FROM products WHERE sku = 'ITEST-SINFOTO'")
    ).resolves.toEqual([]);
    expect(created.after).not.toHaveProperty('level');

    const moved = await db.transaction((tx) =>
      updateProduct(tx, id, { facetValueIds: [], isActive: false })
    );
    expect(moved).toMatchObject({
      after: { facetValueIds: [], isActive: false },
    });
    // FC 084 T2.1: its stock opened the ledger, and the catalog no longer changes it.
    await expect(
      db.transaction((tx) => updateProduct(tx, id, { stock: 0 }))
    ).resolves.toBe('INV_DIRECT_STOCK_EDIT_FORBIDDEN');
    await expect(
      db.transaction((tx) => updateProduct(tx, id, { stock: 3 }))
    ).resolves.toMatchObject({ after: { stock: 3 } });
    await expect(
      db.transaction((tx) => updateProduct(tx, id, { discipline: 'buceo' }))
    ).resolves.toBe('CAT_REFERENCE_INVALID');
    await expect(
      db.transaction((tx) =>
        createProduct(
          tx,
          {
            ...fields,
            sku: 'ITEST-ARNES',
            slug: 'otro',
            facetValueIds: [],
            images: [
              {
                thumbSha256: null,
                zoomSha256: null,
                sha256: sha('a'),
                altEs: null,
                altEn: null,
              },
            ],
          },
          actor
        )
      )
    ).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });

    const page = await listAdminProducts(db, { limit: 100, cursor: null });
    expect(page.hasMore).toBe(false);
    const productsOneByOne = await walk<
      (typeof page.items)[number],
      { k: string; i: number }
    >((cursor) => listAdminProducts(db, { limit: 1, cursor }));
    expect(productsOneByOne.map((p) => p.id)).toEqual(
      page.items.map((p) => p.id)
    );
    // FC 105 F2: the search finds a product by its SKU, without case, and by its state in words.
    const retired = page.items.find((p) => p.id === id);
    const searched = async (q: string, lang?: 'es-MX' | 'en') =>
      (
        await listAdminProducts(db, { limit: 100, cursor: null }, { q, lang })
      ).items.map((p) => p.id);
    expect(await searched(String(retired?.sku).toLowerCase())).toEqual([id]);
    expect(await searched('retirado', 'es-MX')).toContain(id);
    expect(await searched('retired', 'es-MX')).not.toContain(id);
    expect(await searched('zzz-nada')).toEqual([]);
    // The list carries the stored gallery and the property values of each product (FC 049 T2.2).
    expect(page.items.find((p) => p.id === id)).toMatchObject({
      isActive: false,
      facetValueIds: [],
      gallery: [{ sha256: sha('a') }, { sha256: sha('b') }],
    });
    expect(page.items.length).toBeGreaterThanOrEqual(3);
    await expect(readAdminProduct(db, id)).resolves.toMatchObject({
      sku: 'ITEST-ARNES',
    });
    await expect(readAdminProduct(db, 999_999)).resolves.toBeNull();
  });

  it('belongs to several disciplines: found once by each, discounted by a coupon of any, its main row repaired on save (FC 114)', async () => {
    const actor = await anyUserId();
    const created = await db.transaction((tx) =>
      createProduct(
        tx,
        {
          ...fields,
          disciplines: ['campismo', 'escalada', 'montana'],
          sku: 'ITEST-VARIAS',
          slug: 'itest-varias',
          facetValueIds: [],
          images: [
            {
              thumbSha256: null,
              zoomSha256: null,
              sha256: sha('a'),
              altEs: null,
              altEn: null,
            },
          ],
        },
        actor
      )
    );
    if (typeof created === 'string') throw new Error(created);
    const id = created.after.id;
    expect(created.after).toMatchObject({
      discipline: 'escalada',
      disciplines: ['escalada', 'campismo', 'montana'],
    });
    const shownIn = async (discipline: string | null) => {
      const { items, total } = await listProducts(db, {
        discipline,
        sort: 'name',
        lang: 'es-MX',
        page: 1,
        pageSize: 100,
      });
      expect(items).toHaveLength(total);
      return items.filter(({ sku }) => sku === 'ITEST-VARIAS').length;
    };
    expect([
      await shownIn(null),
      await shownIn('escalada'),
      await shownIn('campismo'),
      await shownIn('montana'),
      await shownIn('senderismo'),
    ]).toEqual([1, 1, 1, 1, 0]);
    expect(
      (await findProductDisciplines(db, 'itest-varias')).map(({ slug }) => slug)
    ).toEqual(['escalada', 'campismo', 'montana']);

    const [{ id: camping }] = await db.query<{ id: number }>(
      "SELECT id FROM categories WHERE slug = 'campismo'"
    );
    const coupon = {
      scope_category_id: camping,
    } as Parameters<typeof linkedToScope>[1];
    expect(await linkedToScope(db, coupon, [id, 999_999])).toEqual(
      new Set([id])
    );

    // Without its main row (a product of the moment of the migration) it is still complete…
    await db.query(
      'DELETE FROM product_categories WHERE product_id = ? AND sort_order = 0',
      [id]
    );
    expect(await shownIn('escalada')).toBe(1);
    await expect(readAdminProduct(db, id)).resolves.toMatchObject({
      disciplines: ['escalada', 'campismo', 'montana'],
    });
    // …and any save puts the row back, as the first one.
    await db.transaction((tx) => updateProduct(tx, id, { nameEs: 'Arnés 2' }));
    expect(
      (await findProductDisciplines(db, 'itest-varias')).map(({ slug }) => slug)
    ).toEqual(['escalada', 'campismo', 'montana']);

    const moved = await db.transaction((tx) =>
      updateProduct(tx, id, { disciplines: ['montana', 'campismo'] })
    );
    expect(moved).toMatchObject({
      after: { discipline: 'campismo', disciplines: ['campismo', 'montana'] },
    });
    expect(await shownIn('escalada')).toBe(0);
    await expect(
      db.transaction((tx) =>
        updateProduct(tx, id, { disciplines: ['montana', 'no-existe'] })
      )
    ).resolves.toBe('CAT_REFERENCE_INVALID');
    const found = await listAdminProducts(
      db,
      { limit: 100, cursor: null },
      { q: 'Montaña', lang: 'es-MX' }
    );
    expect(found.items.filter((item) => item.id === id)).toHaveLength(1);
  });

  it('is featured by hand in one of its disciplines: kept, cleared, removed or refused (FC 144 T2.3)', async () => {
    const actor = await anyUserId();
    const created = await db.transaction((tx) =>
      createProduct(
        tx,
        {
          ...fields,
          disciplines: ['escalada', 'montana', 'campismo'],
          featuredDiscipline: 'montana',
          featuredUntil: '2027-01-31',
          sku: 'ITEST-DESTACADO',
          slug: 'itest-destacado',
          facetValueIds: [],
          images: [
            {
              thumbSha256: null,
              zoomSha256: null,
              sha256: sha('a'),
              altEs: null,
              altEn: null,
            },
          ],
        },
        actor
      )
    );
    if (typeof created === 'string') throw new Error(created);
    const { id } = created.after;
    const pin = (discipline: string | null, until: string | null = null) => ({
      featuredDiscipline: discipline,
      featuredUntil: until,
    });
    const january = pin('montana', '2027-01-31');
    expect(created.after).toMatchObject(january);
    const save = async (patch: Parameters<typeof updateProduct>[2]) => {
      const change = await db.transaction((tx) => updateProduct(tx, id, patch));
      return typeof change === 'object' && 'after' in change
        ? change.after
        : change;
    };

    // Absent: kept with its day, by an edit of other fields and by one that moves the disciplines.
    expect(await save({ nameEs: 'Arnés 3' })).toMatchObject(january);
    expect(
      await save({
        discipline: 'montana',
        disciplines: ['campismo', 'montana'],
      })
    ).toMatchObject({ disciplines: ['montana', 'campismo'], ...january });

    // Out of the product's disciplines, or a day without one: refused, and nothing changes.
    const refused = [
      { featuredDiscipline: 'escalada' },
      { disciplines: ['campismo'], featuredDiscipline: 'montana' },
      { featuredUntil: '2027-02-28' },
      { featuredDiscipline: null, featuredUntil: '2027-02-28' },
    ];
    expect(await Promise.all(refused.map(save))).toEqual(
      refused.map(() => 'CAT_VALIDATION_ERROR')
    );
    const kept = await readAdminProduct(db, id);
    expect(kept).toMatchObject({ disciplines: ['montana', 'campismo'] });
    expect(kept).toMatchObject(january);

    // The store reads the day as the calendar has it, whatever the clock of the connection.
    const [read] = await findProductDisciplines(db, 'itest-destacado');
    expect(read).toMatchObject({
      slug: 'montana',
      is_featured: 1,
      featured_until: '2027-01-31',
    });

    // Another discipline takes the place of the first: the unique key never sees two.
    expect(await save({ featuredDiscipline: 'campismo' })).toMatchObject(
      pin('campismo')
    );
    const { items } = await listAdminProducts(
      db,
      { limit: 100, cursor: null },
      { q: 'ITEST-DESTACADO', lang: 'es-MX' }
    );
    expect(items).toMatchObject([pin('campismo')]);

    // The edit that takes the discipline away stops featuring it.
    expect(await save({ disciplines: ['montana'] })).toMatchObject(pin(null));

    // Null stops featuring it, and saving that moves the date of the product by itself.
    await save(january);
    await db.query(
      "UPDATE products SET updated_at = '2026-01-01 00:00:00' WHERE id = ?",
      [id]
    );
    expect(await save({ featuredDiscipline: null })).toMatchObject(pin(null));
    const [{ moved }] = await db.query<{ moved: number }>(
      "SELECT updated_at > '2026-01-01 00:00:00' AS moved FROM products WHERE id = ?",
      [id]
    );
    expect(Number(moved)).toBe(1);
  });

  it('replaces a gallery in order, retiring what leaves and reviving what returns', async () => {
    const [{ id }] = await db.query<{ id: number }>(
      "SELECT id FROM products WHERE sku = 'ITEST-LAST'"
    );
    const gallery = (images: string[]) =>
      db.transaction((tx) =>
        replaceGallery(
          tx,
          id,
          images.map((letter) => ({
            sha256: sha(letter),
            thumbSha256: null,
            zoomSha256: null,
            altEs: null,
            altEn: null,
          }))
        )
      );
    await expect(gallery(['a', 'b'])).resolves.toMatchObject({
      after: {
        gallery: [
          { sha256: sha('a'), isPrimary: true, sortOrder: 0 },
          { sha256: sha('b'), isPrimary: false, sortOrder: 1 },
        ],
      },
    });
    await gallery(['b']);
    await expect(gallery(['a', 'b'])).resolves.toMatchObject({
      after: { gallery: [{ sha256: sha('a') }, { sha256: sha('b') }] },
    });
    const [rows] = await db.query<{ n: number; active: number }>(
      'SELECT COUNT(*) AS n, SUM(is_active) AS active FROM product_media WHERE product_id = ?',
      [id]
    );
    expect([Number(rows.n), Number(rows.active)]).toEqual([2, 2]);
    await expect(gallery(['e'])).resolves.toBe('CAT_REFERENCE_INVALID');
  });

  it('keeps the versions of a photo, reads its largest side and refuses a new photo without them (FC 117 F1)', async () => {
    const [{ id }] = await db.query<{ id: number }>(
      "SELECT id FROM products WHERE sku = 'ITEST-LAST'"
    );
    const versions = [
      [sha('7'), 800],
      [sha('3'), 300],
      [sha('2'), 2000],
      [sha('4'), 1200],
    ] as const;
    for (const [hash, side] of versions) {
      await db.query(
        'INSERT INTO media_blobs (sha256, mime_type, width, height, size_bytes, media_data) VALUES (?, ?, ?, ?, 4, ?)',
        [hash, 'image/webp', side, side, Buffer.from('webp')]
      );
    }
    const photo = (
      main: string,
      thumb: string | null,
      zoom: string | null
    ) => ({
      sha256: sha(main),
      thumbSha256: thumb && sha(thumb),
      zoomSha256: zoom && sha(zoom),
      altEs: null,
      altEn: null,
    });
    const save = (...images: ReturnType<typeof photo>[]) =>
      db.transaction((tx) => replaceGallery(tx, id, images));
    // The page photo of 800 with its thumbnail and its zoom of 2000: the list reads 2000.
    await expect(
      save(photo('7', '3', '2'), photo('a', 'a', null))
    ).resolves.toMatchObject({
      after: {
        gallery: [
          {
            sha256: sha('7'),
            thumbSha256: sha('3'),
            zoomSha256: sha('2'),
            width: 2000,
            height: 2000,
          },
          // A version equal to the photo itself is stored as none.
          { sha256: sha('a'), thumbSha256: null, zoomSha256: null, width: 300 },
        ],
      },
    });
    // A new photo larger than the page, or a page photo without its thumbnail, is refused.
    await expect(save(photo('4', '3', null))).resolves.toBe(
      'CAT_MEDIA_VARIANTS_REQUIRED'
    );
    // Taking the versions away from a photo that has them is refused as well.
    await expect(save(photo('7', null, null))).resolves.toBe(
      'CAT_MEDIA_VARIANTS_REQUIRED'
    );
    // A thumbnail larger than 300 px, or a zoom smaller than the photo, is malformed.
    await expect(save(photo('7', '7', '2'))).resolves.toBe(
      'CAT_VALIDATION_ERROR'
    );
    await expect(save(photo('7', '3', 'a'))).resolves.toBe(
      'CAT_VALIDATION_ERROR'
    );
    // Back to the gallery the next tests read; the versions go once no row names them.
    await save(photo('a', null, null), photo('b', null, null));
    await db.query(
      'DELETE FROM product_media WHERE product_id = ? AND media_sha256 = ?',
      [id, sha('7')]
    );
    await db.query(
      'DELETE FROM media_blobs WHERE sha256 IN (?, ?, ?, ?)',
      versions.map(([hash]) => hash)
    );
  });
});

describe('password reset tokens of migration 007 (FC 042 F0)', () => {
  const USER = '00000000-0000-4000-8000-000000000042';
  const ARGON =
    '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNoaGFzaA';
  const hash = (letter: string) => letter.repeat(64);
  const insert = (tokenHash: string, userId = USER) =>
    db.query(
      'INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, UTC_TIMESTAMP() + INTERVAL 15 MINUTE)',
      [userId, tokenHash]
    );
  const tokensOf = async (userId: string) =>
    Number(
      (
        await db.query<{ n: number }>(
          'SELECT COUNT(*) AS n FROM password_reset_tokens WHERE user_id = ?',
          [userId]
        )
      )[0].n
    );

  beforeAll(async () => {
    await db.query(
      "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, 'reset@example.test', ?, 'Restablece')",
      [USER, ARGON]
    );
  });

  it('keys each link with BIGINT UNSIGNED and looks it up by hash, expiry and use (T0.1)', async () => {
    const [{ column_type }] = await db.query<{ column_type: string }>(
      "SELECT COLUMN_TYPE AS column_type FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'password_reset_tokens' AND COLUMN_NAME = 'id'"
    );
    expect(column_type).toBe('bigint(20) unsigned');
    const lookup = await db.query<{ column_name: string }>(
      "SELECT COLUMN_NAME AS column_name FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'password_reset_tokens' AND INDEX_NAME = 'idx_token_lookup' ORDER BY SEQ_IN_INDEX"
    );
    expect(lookup.map((row) => row.column_name)).toEqual([
      'token_hash',
      'expires_at',
      'consumed_at',
    ]);
  });

  it('stores each token hash once, and only as 64 hexadecimal characters (T2.2)', async () => {
    await insert(hash('a'));
    await expect(insert(hash('a'))).rejects.toThrow(
      'uq_password_reset_tokens_hash'
    );
    await expect(insert('a-plain-token')).rejects.toThrow(
      'ck_password_reset_tokens_hash'
    );
  });

  it('refuses a link for an unknown user and deletes the links with their user (T0.1)', async () => {
    await expect(
      insert(hash('b'), '00000000-0000-4000-8000-0000000000ff')
    ).rejects.toThrow('fk_password_reset_tokens_user');
    await insert(hash('c'));
    expect(await tokensOf(USER)).toBe(2);
    await db.query('DELETE FROM users WHERE id = ?', [USER]);
    expect(await tokensOf(USER)).toBe(0);
  });
});

describe('password reset links on real SQL (passwordResets.ts, FC 042 F1)', () => {
  const USER = '00000000-0000-4000-8000-000000000043';
  const AT = new Date('2026-11-08T18:00:00Z');
  const KEY = Buffer.alloc(32, 9);
  /** Opens a link as `forgot-password` does and reads its token back from the queued mail. */
  const openLink = async () => {
    await db.transaction((tx) => mailResetLink(tx, USER, KEY, AT));
    const [mail] = await db.query<{ payload: string }>(
      "SELECT payload FROM outbox_events WHERE event_type = 'PASSWORD_RESET' AND payload LIKE ? ORDER BY id DESC LIMIT 1",
      [`%${USER}%`]
    );
    const { token } = JSON.parse(mail.payload) as { token: string };
    return decryptTotpSecret(KEY, USER, token).toString('utf8');
  };

  beforeAll(async () => {
    await db.query(
      "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, 'link@example.test', ?, 'Enlace Prueba')",
      [USER, await hashPassword('Glaciar-Norte9$Ruta')]
    );
    await db.transaction((tx) =>
      openSession(tx, {
        challengeId: null,
        userId: USER,
        privileged: false,
        ip: null,
        userAgent: null,
        now: AT,
      })
    );
  });

  it('finds a link only while it is unspent and unexpired (T1.2, T2.2)', async () => {
    const token = await openLink();
    const live = await liveReset(db, token, AT);
    expect(live).toMatchObject({
      userId: USER,
      email: 'link@example.test',
      fullName: 'Enlace Prueba',
    });
    expect(
      await liveReset(db, token, new Date(AT.getTime() + 15 * 60_000))
    ).toBeNull();
    expect(await liveReset(db, 'f'.repeat(64), AT)).toBeNull();
  });

  it('changes the password, spends every link, ends every session, forgets every device, audits and queues the alert (T2.3)', async () => {
    // Enmienda 3: a device the account remembered before the reset.
    await db.query(
      'INSERT INTO user_trusted_devices (user_id, device_token_hash, expires_at) VALUES (?, ?, ?)',
      [USER, 'd'.repeat(64), new Date(AT.getTime() + 60_000)]
    );
    const other = await openLink();
    const token = await openLink();
    const live = await liveReset(db, token, AT);
    if (live === null) throw new Error('link not found');
    const hash = await hashPassword('Nueva-Cumbre8&Paso');
    expect(await completeReset(db, live, hash, AT, '203.0.113.9')).toBe(true);
    const [user] = await db.query<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = ?',
      [USER]
    );
    expect(user.password_hash).toBe(hash);
    expect(await liveReset(db, other, AT)).toBeNull();
    const [open] = await db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM password_reset_tokens WHERE user_id = ? AND consumed_at IS NULL',
      [USER]
    );
    expect(Number(open.n)).toBe(0);
    const [sessions] = await db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM user_sessions WHERE user_id = ?',
      [USER]
    );
    expect(Number(sessions.n)).toBe(0);
    const [devices] = await db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM user_trusted_devices WHERE user_id = ?',
      [USER]
    );
    expect(Number(devices.n)).toBe(0);
    const [audit] = await db.query<{ action: string; ip_address: string }>(
      "SELECT action, ip_address FROM audit_log WHERE user_id = ? AND action = 'PASSWORD_RESET'",
      [USER]
    );
    expect(audit).toEqual({
      action: 'PASSWORD_RESET',
      ip_address: '203.0.113.9',
    });
    const [mail] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM outbox_events WHERE event_type = 'PASSWORD_CHANGED' AND payload LIKE ?",
      [`%${USER}%`]
    );
    expect(Number(mail.n)).toBe(1);
    // The same link a second time changes nothing.
    expect(await completeReset(db, live, hash, AT, null)).toBe(false);
  });
});

describe('the owner role and its out-of-band account on real SQL (migration 008, ownerProvision.ts, FC 044 F0)', () => {
  const KEY = Buffer.alloc(32, 8);
  const AT = new Date('2026-11-11T18:00:00Z');
  const DEPS = { totpKey: KEY, now: AT };
  const REQUEST = {
    email: 'owner@example.test',
    fullName: 'GrayMan',
    recover: false,
  };
  const count = async (table: string, userId: string) => {
    const sql: Record<string, string> = {
      user_sessions:
        'SELECT COUNT(*) AS n FROM user_sessions WHERE user_id = ?',
      two_factor_auth:
        'SELECT COUNT(*) AS n FROM two_factor_auth WHERE user_id = ?',
      two_factor_backup_codes:
        'SELECT COUNT(*) AS n FROM two_factor_backup_codes WHERE user_id = ?',
      open_links:
        'SELECT COUNT(*) AS n FROM password_reset_tokens WHERE user_id = ? AND consumed_at IS NULL',
    };
    const [row] = await db.query<{ n: number }>(sql[table], [userId]);
    return Number(row.n);
  };

  it('seeds owner active with every permission, like admin (T0.1, T2.1)', async () => {
    const [role] = await db.query<{ is_active: number }>(
      "SELECT is_active FROM roles WHERE id = 'owner'"
    );
    expect(Number(role.is_active)).toBe(1);
    const [{ missing }] = await db.query<{ missing: number }>(
      "SELECT COUNT(*) AS missing FROM permissions p WHERE NOT EXISTS (SELECT 1 FROM role_permissions r WHERE r.role_id = 'owner' AND r.permission_id = p.id)"
    );
    expect(Number(missing)).toBe(0);
  });

  it('provisions one owner with an unmatchable hash and a queued link, then refuses a second (T1.1a, T2.2)', async () => {
    expect(await provisionOwner(db, REQUEST, DEPS)).toBe('OWNER_PROVISIONED');
    const [user] = await db.query<{
      id: string;
      full_name: string;
      password_hash: string;
    }>('SELECT id, full_name, password_hash FROM users WHERE email = ?', [
      REQUEST.email,
    ]);
    expect(user.full_name).toBe('GrayMan');
    expect(user.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    const capabilities = await capabilitiesOf(db, user.id);
    expect(capabilities.roles).toEqual(['owner']);
    expect(capabilities.permissions).toHaveLength(PERMISSIONS.length);
    expect(await count('open_links', user.id)).toBe(1);
    const [audit] = await db.query<{ after_state: string }>(
      "SELECT after_state FROM audit_log WHERE action = 'OWNER_PROVISIONED' AND entity_id = ?",
      [user.id]
    );
    expect(JSON.parse(audit.after_state)).toEqual({
      role: 'owner',
      created: true,
    });
    expect(
      await provisionOwner(
        db,
        { ...REQUEST, email: 'second@example.test' },
        DEPS
      )
    ).toBe('OWNER_ALREADY_EXISTS');
    const [second] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM users WHERE email = 'second@example.test'"
    );
    expect(Number(second.n)).toBe(0);
  });

  it('recovers the owner: no authenticator, backup code, session nor old link left, one new link (T1.1b, T2.4)', async () => {
    const [{ id }] = await db.query<{ id: string }>(
      'SELECT id FROM users WHERE email = ?',
      [REQUEST.email]
    );
    await db.query(
      "INSERT INTO two_factor_auth (user_id, totp_secret_encrypted, is_totp_enabled) VALUES (?, 'v1:a:b:c', 1)",
      [id]
    );
    await db.query(
      'INSERT INTO two_factor_backup_codes (user_id, code_hash) VALUES (?, ?)',
      [id, 'c'.repeat(64)]
    );
    await db.transaction((tx) =>
      openSession(tx, {
        challengeId: null,
        userId: id,
        privileged: true,
        ip: null,
        userAgent: null,
        now: AT,
      })
    );
    expect(
      await recoverOwner(db, { ...REQUEST, email: 'second@example.test' }, DEPS)
    ).toBe('OWNER_NOT_FOUND');
    expect(await count('user_sessions', id)).toBe(1);
    expect(await recoverOwner(db, REQUEST, DEPS)).toBe(
      'OWNER_RECOVERY_DISPATCHED'
    );
    expect(await count('two_factor_auth', id)).toBe(0);
    expect(await count('two_factor_backup_codes', id)).toBe(0);
    expect(await count('user_sessions', id)).toBe(0);
    expect(await count('open_links', id)).toBe(1);
    const [mail] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM outbox_events WHERE event_type = 'PASSWORD_RESET' AND payload LIKE ?",
      [`%${id}%`]
    );
    expect(Number(mail.n)).toBe(2);
  });
});

describe('the phone and the book of addresses of an account on real SQL (migration 011, accountAddresses.ts, FC 051 F0)', () => {
  const KEY = Buffer.alloc(32, 5);
  const ARGON =
    '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNoaGFzaA';
  const idOf = async (email: string) =>
    (
      await db.query<{ id: string }>('SELECT id FROM users WHERE email = ?', [
        email,
      ])
    )[0].id;
  const signUp = async (email: string) => {
    await createCustomer(db, {
      email,
      passwordHash: ARGON,
      fullName: 'Prueba',
    });
    return idOf(email);
  };
  /**
   * An account from before FC 055, whose sign-up wrote its postal code as a first address,
   * incomplete and the default: they keep it untouched (T2.5), and the book still completes it.
   */
  const legacySignUp = async (email: string, code: string) => {
    const id = await signUp(email);
    const addressId = randomUUID();
    await db.query(
      'INSERT INTO user_addresses (id, user_id, state_code, is_complete, address_enc) VALUES (?, ?, ?, 0, ?)',
      [
        addressId,
        id,
        'ZAC',
        encryptPii(
          KEY,
          `${id}|${addressId}`,
          'user_address',
          JSON.stringify({ postalCode: code })
        ),
      ]
    );
    await db.query('UPDATE users SET default_address_id = ? WHERE id = ?', [
      addressId,
      id,
    ]);
    return id;
  };
  const casa = (label: string, postalCode = '98612') => ({
    label,
    name: 'Ana Pérez López',
    phone: '4929421780',
    street: 'Av. Barones',
    exteriorNumber: '209',
    neighborhood: 'Las Américas',
    municipality: 'Guadalupe',
    stateCode: 'ZAC',
    postalCode,
  });
  const add = (userId: string, label: string, wantsDefault = false) =>
    db.transaction((tx) =>
      createAddress(tx, KEY, userId, casa(label), wantsDefault)
    );
  const defaultOf = async (userId: string) =>
    (
      await db.query<{ default_address_id: string | null }>(
        'SELECT default_address_id FROM users WHERE id = ?',
        [userId]
      )
    )[0].default_address_id;

  it('keeps the incomplete address an account from before FC 055 was given at sign-up: the default, only as ciphertext, readable only by its account (T2.5)', async () => {
    const id = await legacySignUp('postal@example.test', '98612');
    const rows = await db.query<{
      id: string;
      state_code: string;
      is_complete: number;
      address_enc: Buffer;
    }>(
      'SELECT id, state_code, is_complete, address_enc FROM user_addresses WHERE user_id = ?',
      [id]
    );
    expect(rows).toHaveLength(1);
    expect([rows[0].state_code, Number(rows[0].is_complete)]).toEqual([
      'ZAC',
      0,
    ]);
    expect(Buffer.from(rows[0].address_enc).includes('98612')).toBe(false);
    expect(await defaultOf(id)).toBe(rows[0].id);
    expect(await accountDelivery(db, KEY, id)).toEqual({
      phone: null,
      postalCode: '98612',
      stateCode: 'ZAC',
      // FC 067: the language of the account's mail comes with it, Spanish by default.
      preferredLocale: 'es-MX',
    });
    expect(await accountDelivery(db, null, id)).toEqual({
      phone: null,
      postalCode: null,
      stateCode: null,
      preferredLocale: 'es-MX',
    });
    // The same bytes do not open for another account.
    const other = await signUp('otro-cp@example.test');
    await db.query('UPDATE user_addresses SET user_id = ? WHERE id = ?', [
      other,
      rows[0].id,
    ]);
    await db.query('UPDATE users SET default_address_id = ? WHERE id = ?', [
      rows[0].id,
      other,
    ]);
    await expect(accountDelivery(db, KEY, other)).rejects.toThrow();
  });

  it('writes no address at sign-up and leaves no default, and reads none (FC 055 T2.1)', async () => {
    const id = await signUp('nopostal@example.test');
    expect(await listAddresses(db, KEY, id)).toEqual([]);
    expect(await defaultOf(id)).toBeNull();
    expect(await accountDelivery(db, KEY, id)).toEqual({
      phone: null,
      postalCode: null,
      stateCode: null,
      preferredLocale: 'es-MX',
    });
  });

  it('keeps the phone sealed for its account (T1.1, T2.2)', async () => {
    const id = await signUp('phone@example.test');
    await db.transaction((tx) =>
      updateProfile(tx, KEY, id, { fullName: 'Ana Nueva', phone: '4929421780' })
    );
    const [row] = await db.query<{ full_name: string; phone_enc: Buffer }>(
      'SELECT full_name, phone_enc FROM users WHERE id = ?',
      [id]
    );
    expect(row.full_name).toBe('Ana Nueva');
    expect(Buffer.from(row.phone_enc).includes('4929421780')).toBe(false);
    expect((await accountDelivery(db, KEY, id)).phone).toBe('4929421780');
  });

  it('adds up to five addresses under the lock, the first one the default, and refuses the sixth (T2.4)', async () => {
    const id = await signUp('book@example.test');
    const first = await add(id, 'Casa 0');
    expect(first).toMatchObject({ isDefault: true, isComplete: true });
    for (const n of [1, 2, 3, 4]) await add(id, `Casa ${n}`);
    expect(await add(id, 'Casa 5')).toBe('ADDRESS_LIMIT_REACHED');
    const book = await listAddresses(db, KEY, id);
    expect(book.map((a) => a.label)).toEqual([
      'Casa 0',
      'Casa 1',
      'Casa 2',
      'Casa 3',
      'Casa 4',
    ]);
    expect(book.filter((a) => a.isDefault).map((a) => a.label)).toEqual([
      'Casa 0',
    ]);
    // Another account has its own five.
    const other = await signUp('book2@example.test');
    expect(await add(other, 'Mía')).toMatchObject({ isDefault: true });
  });

  it('completes an address, makes another the default, and moves the default when it is deleted (T1.3, T2.4)', async () => {
    const id = await legacySignUp('moves@example.test', '98612');
    const [signUpAddress] = await listAddresses(db, KEY, id);
    expect(signUpAddress).toMatchObject({ isComplete: false, street: null });
    await expect(
      db.transaction((tx) =>
        updateAddress(tx, KEY, id, signUpAddress.id, casa('Casa'))
      )
    ).resolves.toEqual({
      id: signUpAddress.id,
      isDefault: true,
      isComplete: true,
    });
    const second = (await add(id, 'Oficina')) as { id: string };
    const third = (await add(id, 'Papás')) as { id: string };
    await expect(
      db.transaction((tx) =>
        updateAddress(tx, KEY, id, second.id, { isDefault: true })
      )
    ).resolves.toMatchObject({ isDefault: true, isComplete: true });
    expect(await defaultOf(id)).toBe(second.id);
    // The default goes: the foreign key clears it and the newest left takes its place.
    expect(
      await db.transaction((tx) => deleteAddress(tx, id, second.id))
    ).toBeNull();
    expect(await defaultOf(id)).toBe(third.id);
    await db.transaction((tx) => deleteAddress(tx, id, third.id));
    await db.transaction((tx) => deleteAddress(tx, id, signUpAddress.id));
    expect(await defaultOf(id)).toBeNull();
    expect(await listAddresses(db, KEY, id)).toEqual([]);
  });

  it('never opens another account’s address: an id of someone else reads as one that does not exist (T2.3)', async () => {
    const ana = await signUp('ana-idor@example.test');
    const luis = await signUp('luis-idor@example.test');
    const mine = (await add(ana, 'Casa')) as { id: string };
    await expect(
      db.transaction((tx) => updateAddress(tx, KEY, luis, mine.id, casa('X')))
    ).resolves.toBe('ADDRESS_NOT_FOUND');
    await expect(
      db.transaction((tx) =>
        updateAddress(tx, KEY, luis, mine.id, { isDefault: true })
      )
    ).resolves.toBe('ADDRESS_NOT_FOUND');
    await expect(
      db.transaction((tx) => deleteAddress(tx, luis, mine.id))
    ).resolves.toBe('ADDRESS_NOT_FOUND');
    expect(await listAddresses(db, KEY, ana)).toHaveLength(1);
    expect(await defaultOf(luis)).toBeNull();
  });

  it('refuses a state that is not a shipping zone and a flag that is not 0 or 1 (foreign key, CHECK)', async () => {
    const id = await signUp('constraints@example.test');
    const insert = (state: string, complete: number) =>
      db.query(
        'INSERT INTO user_addresses (id, user_id, state_code, is_complete, address_enc) VALUES (UUID(), ?, ?, ?, ?)',
        [id, state, complete, Buffer.from('x')]
      );
    await expect(insert('ZZZ', 1)).rejects.toThrow();
    await expect(insert('zac', 1)).rejects.toThrow();
    await expect(insert('ZAC', 2)).rejects.toThrow();
    await expect(insert('ZAC', 1)).resolves.toBeDefined();
  });

  it('takes the addresses with the account (ON DELETE CASCADE) and leaves the owner untouched (T2.1)', async () => {
    const id = await legacySignUp('cascade@example.test', '98612');
    await db.query('DELETE FROM users WHERE id = ?', [id]);
    expect(
      (
        await db.query<{ n: number }>(
          'SELECT COUNT(*) AS n FROM user_addresses WHERE user_id = ?',
          [id]
        )
      )[0].n
    ).toBe(0);
    const [owners] = await db.query<{ touched: number }>(
      "SELECT COUNT(*) AS touched FROM users u JOIN user_roles r ON r.user_id = u.id AND r.role_id = 'owner' WHERE u.phone_enc IS NOT NULL OR u.default_address_id IS NOT NULL"
    );
    expect(Number(owners.touched)).toBe(0);
  });

  it('retired the postal code and state columns of migration 009 (T2.1)', async () => {
    const [gone] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME IN ('shipping_postal_code_enc', 'shipping_state')"
    );
    expect(Number(gone.n)).toBe(0);
  });
});

describe('the link to the Stripe customer of an account on real SQL (migration 013, stripeCustomer.ts, FC 054 F0)', () => {
  const ARGON =
    '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNoaGFzaA';
  const signUp = async (email: string) => {
    await createCustomer(db, {
      email,
      passwordHash: ARGON,
      fullName: 'Prueba',
    });
    return (
      await db.query<{ id: string }>('SELECT id FROM users WHERE email = ?', [
        email,
      ])
    )[0].id;
  };
  const cardsDouble = (customer: string) => {
    const made: string[] = [];
    return {
      made,
      port: {
        async createCustomer(userId: string) {
          made.push(userId);
          return customer;
        },
        listCards: async () => [],
        cardOwner: async () => null,
        deleteCustomer: async () => undefined,
        detachCard: async () => undefined,
        createSetupSession: async () => 'https://checkout.stripe.com/c/x',
      },
    };
  };

  it('links an account to its customer once, and gives the same one back (T0.1)', async () => {
    const id = await signUp('stripe-link@example.test');
    expect(await linkedCustomer(db, id)).toBeNull();
    const { port, made } = cardsDouble('cus_real_1');
    expect(await ensureCustomer(db, port, id)).toBe('cus_real_1');
    expect(await ensureCustomer(db, port, id)).toBe('cus_real_1');
    expect(made).toEqual([id]);
    expect(await linkedCustomer(db, id)).toBe('cus_real_1');
  });

  it('refuses a second account with the same customer, and a link for an account that does not exist', async () => {
    const one = await signUp('stripe-one@example.test');
    const two = await signUp('stripe-two@example.test');
    await ensureCustomer(db, cardsDouble('cus_shared').port, one);
    await expect(
      ensureCustomer(db, cardsDouble('cus_shared').port, two)
    ).rejects.toThrow();
    await expect(
      db.query(
        'INSERT INTO user_stripe_customers (user_id, stripe_customer_id) VALUES (?, ?)',
        ['00000000-0000-4000-8000-0000000000ff', 'cus_ghost']
      )
    ).rejects.toThrow();
  });

  it('takes the link with the account (ON DELETE CASCADE) and holds no card data in any column (T2.1)', async () => {
    const id = await signUp('stripe-cascade@example.test');
    await ensureCustomer(db, cardsDouble('cus_gone').port, id);
    await db.query('DELETE FROM users WHERE id = ?', [id]);
    expect(await linkedCustomer(db, id)).toBeNull();
    const columns = await db.query<{ name: string }>(
      "SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_stripe_customers' ORDER BY ORDINAL_POSITION"
    );
    expect(columns.map((column) => column.name)).toEqual([
      'user_id',
      'stripe_customer_id',
      'created_at',
      'updated_at',
    ]);
  });

  it('leaves the owner without a link, and no order refers to the table (T0.1, T2.3)', async () => {
    const [owners] = await db.query<{ linked: number }>(
      "SELECT COUNT(*) AS linked FROM user_stripe_customers c JOIN user_roles r ON r.user_id = c.user_id AND r.role_id = 'owner'"
    );
    expect(Number(owners.linked)).toBe(0);
    const [refs] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = 'user_stripe_customers'"
    );
    expect(Number(refs.n)).toBe(0);
  });
});

describe('the shipping configuration on real SQL (migration 014, shippingAdmin.ts, FC 061 F0 F1)', () => {
  const ARGON =
    '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNoaGFzaA';
  const LINE = {
    quantity: 1,
    weightGrams: 1200,
    lengthMm: 500,
    widthMm: 300,
    heightMm: 200,
    classId: 1,
  };
  const quote = (stateCode: string) =>
    shipping.quote({ stateCode, lines: [LINE], itemsTotalMxnCents: 185_000 });
  const actor = async () => {
    await createCustomer(db, {
      email: 'shipping-admin@example.test',
      passwordHash: ARGON,
      fullName: 'Prueba',
    });
    const [row] = await db.query<{ id: string }>(
      'SELECT id FROM users WHERE email = ?',
      ['shipping-admin@example.test']
    );
    return { userId: row.id, ip: '203.0.113.9' };
  };
  /** The suite's own setup: a flat national rate (strategy 1) is the active one. */
  const restoreSuiteConfig = () =>
    db.query(
      'UPDATE shipping_configs SET active_strategy_id = 1, is_free_shipping_active = 0, free_shipping_threshold_mxn_cents = NULL WHERE id = 1'
    );

  it('seeds a ZONE_RATE rate of 150.00 for each of the 32 states, and the permission for owner and admin (T0.1, T2.1)', async () => {
    const [zones] = await db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM shipping_zones z JOIN shipping_rules r ON r.strategy_id = 2 AND r.zone_id = z.id AND r.is_active = 1 AND r.rate_mxn_cents = 15000 WHERE z.is_active = 1'
    );
    expect(Number(zones.n)).toBe(32);
    const granted = await db.query<{ role_id: string }>(
      "SELECT role_id FROM role_permissions WHERE permission_id = 'shipping:manage' ORDER BY role_id"
    );
    expect(granted.map((row) => row.role_id)).toEqual(['admin', 'owner']);
  });

  it('quotes every state on the seeded rates once ZONE_RATE is the active strategy (T2.1, T2.2)', async () => {
    await db.query(
      'UPDATE shipping_configs SET active_strategy_id = 2 WHERE id = 1'
    );
    for (const stateCode of ['AGU', 'CMX', 'ZAC', 'YUC']) {
      expect(await quote(stateCode)).toMatchObject({
        serviceable: true,
        totalMxnCents: 15000,
      });
    }
    await restoreSuiteConfig();
  });

  it('reads the view, then saves free shipping and the 32 rates in one transaction each, with audit (T1.1, T1.2, T2.3)', async () => {
    const who = await actor();
    const before = await readShippingAdmin(db);
    expect(before.zones).toHaveLength(32);
    expect(before.strategies).toHaveLength(5);
    expect(before.rules).toHaveLength(32);

    const config = await db.transaction((tx) =>
      updateShippingConfig(
        tx,
        {
          strategyId: 2,
          isFreeShippingActive: true,
          freeShippingThresholdMxnCents: 100_000,
        },
        who
      )
    );
    expect(config).toMatchObject({
      config: {
        strategyId: 2,
        isFreeShippingActive: true,
        freeShippingThresholdMxnCents: 100_000,
      },
    });
    expect(await quote('ZAC')).toMatchObject({
      serviceable: true,
      totalMxnCents: 0,
    });

    const rules = await db.transaction((tx) =>
      updateShippingRules(
        tx,
        {
          rules: before.zones.map((zone) => ({
            zoneId: zone.id,
            rateMxnCents: zone.code === 'ZAC' ? 9900 : 20000,
          })),
        },
        who
      )
    );
    expect(rules).toMatchObject({ rules: expect.any(Array) });
    const [count] = await db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM shipping_rules WHERE strategy_id = 2'
    );
    expect(Number(count.n)).toBe(32);
    await db.query(
      'UPDATE shipping_configs SET is_free_shipping_active = 0, free_shipping_threshold_mxn_cents = NULL WHERE id = 1'
    );
    expect(await quote('ZAC')).toMatchObject({
      serviceable: true,
      totalMxnCents: 9900,
    });
    expect(await quote('AGU')).toMatchObject({
      serviceable: true,
      totalMxnCents: 20000,
    });

    const audit = await db.query<{
      action: string;
      before_state: string;
      after_state: string;
    }>(
      "SELECT action, before_state, after_state FROM audit_log WHERE user_id = ? AND action IN ('SHIPPING_CONFIG_UPDATED', 'SHIPPING_RULES_UPDATED') ORDER BY id",
      [who.userId]
    );
    expect(audit.map((row) => row.action)).toEqual([
      'SHIPPING_CONFIG_UPDATED',
      'SHIPPING_RULES_UPDATED',
    ]);
    expect(JSON.parse(audit[0].after_state)).toMatchObject({
      isFreeShippingActive: true,
    });
    await restoreSuiteConfig();
  });

  it('refuses a strategy with no active rates and leaves the configuration as it was (A04)', async () => {
    const who = await actor();
    const outcome = await db.transaction((tx) =>
      updateShippingConfig(
        tx,
        {
          strategyId: 4,
          isFreeShippingActive: false,
          freeShippingThresholdMxnCents: null,
        },
        who
      )
    );
    expect(outcome).toBe('SHIPPING_STRATEGY_UNAVAILABLE');
    const [row] = await db.query<{ active_strategy_id: number }>(
      'SELECT active_strategy_id FROM shipping_configs WHERE id = 1'
    );
    expect(Number(row.active_strategy_id)).toBe(1);
  });
});

describe('the language of the mail on real SQL (migration 015, identity.ts, accountAddresses.ts, FC 067 F0 F1)', () => {
  const ARGON =
    '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNoaGFzaA';
  const KEY_PII = Buffer.alloc(32, 9);
  const signUp = async (email: string, preferredLocale?: 'es-MX' | 'en') => {
    await createCustomer(db, {
      email,
      passwordHash: ARGON,
      fullName: 'Prueba',
      preferredLocale,
    });
    return (
      await db.query<{ id: string; preferred_locale: string }>(
        'SELECT id, preferred_locale FROM users WHERE email = ?',
        [email]
      )
    )[0];
  };

  it('keeps the language an account chose at sign-up, and Mexican Spanish when it chose none (T0.1, T2.2)', async () => {
    expect((await signUp('lang-en@example.test', 'en')).preferred_locale).toBe(
      'en'
    );
    expect((await signUp('lang-es@example.test')).preferred_locale).toBe(
      'es-MX'
    );
  });

  it('refuses a language outside the catalog in the account and in the order (T1.2)', async () => {
    const { id } = await signUp('lang-check@example.test');
    await expect(
      db.query('UPDATE users SET preferred_locale = ? WHERE id = ?', ['fr', id])
    ).rejects.toThrow('ck_users_preferred_locale');
    await expect(
      db.query("UPDATE orders SET locale = 'fr' ORDER BY id LIMIT 1")
    ).rejects.toThrow('ck_orders_locale');
  });

  it('changes the language with the profile, and leaves it alone when the profile names none', async () => {
    const { id } = await signUp('lang-profile@example.test', 'en');
    await db.transaction((tx) =>
      updateProfile(tx, KEY_PII, id, {
        fullName: 'Prueba Dos',
        phone: '4929421780',
      })
    );
    const read = async () =>
      (
        await db.query<{ preferred_locale: string }>(
          'SELECT preferred_locale FROM users WHERE id = ?',
          [id]
        )
      )[0].preferred_locale;
    expect(await read()).toBe('en');
    await db.transaction((tx) =>
      updateProfile(tx, KEY_PII, id, {
        fullName: 'Prueba Dos',
        phone: '4929421780',
        preferredLocale: 'es-MX',
      })
    );
    expect(await read()).toBe('es-MX');
  });

  it('FC 092 F1b · changes the language alone, with no phone, and leaves the name and the phone as they were', async () => {
    const { id } = await signUp('lang-alone@example.test', 'es-MX');
    const [before] = await db.query<{ full_name: string }>(
      'SELECT full_name FROM users WHERE id = ?',
      [id]
    );
    const name = await db.transaction((tx) =>
      updateProfile(tx, KEY_PII, id, { preferredLocale: 'en' })
    );
    expect(name).toBe(before.full_name);
    const [after] = await db.query<{
      preferred_locale: string;
      phone_enc: Buffer | null;
    }>('SELECT preferred_locale, phone_enc FROM users WHERE id = ?', [id]);
    expect(after.preferred_locale).toBe('en');
    expect(after.phone_enc).toBeNull();
    await db.transaction((tx) =>
      updateProfile(tx, KEY_PII, id, { phone: '4929421780' })
    );
    await db.transaction((tx) =>
      updateProfile(tx, KEY_PII, id, { fullName: 'Solo Nombre' })
    );
    expect((await accountDelivery(db, KEY_PII, id)).phone).toBe('4929421780');
  });

  it('stores the language of every order the suite made, never outside the catalog (T2.4)', async () => {
    const [outside] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM orders WHERE locale NOT IN ('es-MX', 'en')"
    );
    expect(Number(outside.n)).toBe(0);
    const [made] = await db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM orders'
    );
    expect(Number(made.n)).toBeGreaterThan(0);
  });
});

describe('the fulfillment of an order on real SQL (migration 016, ordersFsm.ts, FC 068 F0 F1)', () => {
  const ARGON =
    '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNoaGFzaA';
  const SHIPMENT = {
    carrier: 'DHL',
    trackingNumber: '1234567890',
    trackingUrl: 'https://www.dhl.com/track?id=1234567890',
  };

  /** A paid order the suite already made, and an operator to act. */
  async function paidOrder() {
    const [order] = await db.query<{ order_number: string }>(
      'SELECT order_number FROM orders WHERE status_id = 2 ORDER BY id LIMIT 1'
    );
    await createCustomer(db, {
      email: 'operator@example.test',
      passwordHash: ARGON,
      fullName: 'Operador',
    });
    const [user] = await db.query<{ id: string }>(
      'SELECT id FROM users WHERE email = ?',
      ['operator@example.test']
    );
    return { number: order.order_number, actor: { userId: user.id, ip: null } };
  }
  const statusOf = async (number: string) =>
    (
      await db.query<{ status_id: number }>(
        'SELECT status_id FROM orders WHERE order_number = ?',
        [number]
      )
    )[0].status_id;
  const reset = (number: string) =>
    db.query(
      'UPDATE orders SET status_id = 2, carrier = NULL, tracking_number = NULL, tracking_url = NULL, shipped_at = NULL, delivered_at = NULL WHERE order_number = ?',
      [number]
    );

  it('seeds the three states, the permission for owner, admin and staff_orders, and starts with nothing in fulfillment (T0.1)', async () => {
    const states = await db.query<{ code: string }>(
      'SELECT code FROM order_statuses WHERE id IN (7, 8, 9) ORDER BY id'
    );
    expect(states.map((row) => row.code)).toEqual([
      'PREPARING',
      'SHIPPED',
      'DELIVERED',
    ]);
    const roles = await db.query<{ role_id: string }>(
      "SELECT role_id FROM role_permissions WHERE permission_id = 'orders:manage' ORDER BY role_id"
    );
    expect(roles.map((row) => row.role_id)).toEqual([
      'admin',
      'owner',
      'staff_orders',
    ]);
  });

  it('walks a paid order through the three steps on the database, with the parcel and the times, and queues the two notices (T1.1, T2.1, T2.2)', async () => {
    const { number, actor } = await paidOrder();
    const run = (step: 'prepare' | 'ship' | 'deliver') =>
      db.transaction((tx) =>
        transitionOrder(
          tx,
          step,
          number,
          step === 'ship' ? SHIPMENT : null,
          actor,
          new Date()
        )
      );
    expect(await run('prepare')).toMatchObject({ fulfillment: 'PREPARING' });
    expect(await statusOf(number)).toBe(7);
    expect(await run('prepare')).toBe('ORDER_STATUS_CONFLICT');
    expect(await run('ship')).toMatchObject({
      fulfillment: 'SHIPPED',
      carrier: 'DHL',
      trackingNumber: '1234567890',
    });
    expect(await run('deliver')).toMatchObject({ fulfillment: 'DELIVERED' });
    expect(await statusOf(number)).toBe(9);
    const queued = await db.query<{ event_type: string }>(
      "SELECT event_type FROM outbox_events WHERE event_type IN ('ORDER_PREPARED', 'ORDER_SHIPPED') AND payload LIKE CONCAT('%', (SELECT id FROM orders WHERE order_number = ?), '%') ORDER BY id",
      [number]
    );
    expect(queued.map((row) => row.event_type)).toEqual([
      'ORDER_PREPARED',
      'ORDER_SHIPPED',
    ]);
    await reset(number);
  });

  it('refuses to fulfil an order that was not paid, and writes nothing (T2.1)', async () => {
    const { actor } = await paidOrder();
    const [pending] = await db.query<{ order_number: string }>(
      'SELECT order_number FROM orders WHERE status_id <> 2 ORDER BY id LIMIT 1'
    );
    const before = await statusOf(pending.order_number);
    const outcome = await db.transaction((tx) =>
      transitionOrder(
        tx,
        'deliver',
        pending.order_number,
        null,
        actor,
        new Date()
      )
    );
    expect(outcome).toBe('ORDER_STATUS_CONFLICT');
    expect(await statusOf(pending.order_number)).toBe(before);
    expect(
      await db.transaction((tx) =>
        transitionOrder(
          tx,
          'prepare',
          'YEK-2026-NOPE0000',
          null,
          actor,
          new Date()
        )
      )
    ).toBe('ORDER_NOT_FOUND');
  });

  it('the database itself keeps a shipped or delivered order from losing its parcel, and a paid order in fulfillment keeps its payment', async () => {
    const { number } = await paidOrder();
    await expect(
      db.query('UPDATE orders SET status_id = 8 WHERE order_number = ?', [
        number,
      ])
    ).rejects.toThrow('ck_orders_fulfillment');
    await expect(
      db.query(
        "UPDATE orders SET status_id = 9, carrier = 'DHL', tracking_number = '1', shipped_at = NOW() WHERE order_number = ?",
        [number]
      )
    ).rejects.toThrow('ck_orders_fulfillment');
    // An order being prepared is still a paid one: the paid-at check allows it.
    await db.query('UPDATE orders SET status_id = 7 WHERE order_number = ?', [
      number,
    ]);
    expect(await statusOf(number)).toBe(7);
    await reset(number);
  });
});

describe('returns and refunds on real SQL (migration 017, returnsService.ts, FC 071 F0 F1)', () => {
  const ARGON =
    '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNoaGFzaA';

  async function user(email: string, name: string) {
    await createCustomer(db, { email, passwordHash: ARGON, fullName: name });
    const [row] = await db.query<{ id: string }>(
      'SELECT id FROM users WHERE email = ?',
      [email]
    );
    return row.id;
  }

  /** A delivered order of a buyer, from a paid one the suite already made; `undo` puts it back. */
  async function deliveredOrder() {
    const buyer = await user('returns.buyer@example.test', 'Compradora');
    const [order] = await db.query<{
      id: number;
      order_number: string;
      total_mxn_cents: number;
    }>(
      'SELECT id, order_number, total_mxn_cents FROM orders WHERE status_id = 2 ORDER BY id LIMIT 1'
    );
    await db.query(
      "UPDATE orders SET user_id = ?, status_id = 9, carrier = 'DHL', tracking_number = '1', shipped_at = NOW(), delivered_at = NOW() WHERE id = ?",
      [buyer, order.id]
    );
    const [item] = await db.query<{ sku: string; quantity: number }>(
      'SELECT sku, quantity FROM order_items WHERE order_id = ? ORDER BY id LIMIT 1',
      [order.id]
    );
    const undo = async () => {
      await db.query(
        'DELETE FROM order_return_items WHERE return_id IN (SELECT id FROM order_returns WHERE order_id = ?)',
        [order.id]
      );
      await db.query('DELETE FROM order_returns WHERE order_id = ?', [
        order.id,
      ]);
      await db.query(
        'UPDATE orders SET user_id = NULL, status_id = 2, carrier = NULL, tracking_number = NULL, shipped_at = NULL, delivered_at = NULL WHERE id = ?',
        [order.id]
      );
    };
    return { buyer, order, item, undo };
  }

  it('adds allows_return to products and lines (default returnable), the permissions and who holds them (T0.1)', async () => {
    const columns = await db.query<{ table_name: string }>(
      "SELECT TABLE_NAME AS table_name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'allows_return' ORDER BY TABLE_NAME"
    );
    // A family keeps the rule its variants share (FC 148).
    expect(columns.map((row) => row.table_name)).toEqual([
      'order_items',
      'products',
      'product_families',
    ]);
    const [{ n }] = await db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM products WHERE allows_return = 0'
    );
    expect(Number(n)).toBe(0);
    const grants = await db.query<{ permission_id: string; role_id: string }>(
      "SELECT permission_id, role_id FROM role_permissions WHERE permission_id LIKE 'returns:%' ORDER BY permission_id, role_id"
    );
    expect(grants.map((row) => `${row.permission_id}/${row.role_id}`)).toEqual([
      'returns:confirm/admin',
      'returns:confirm/owner',
      'returns:override_cancelled_card/admin',
      'returns:override_cancelled_card/owner',
      'returns:prepare/admin',
      'returns:prepare/owner',
      'returns:prepare/staff_orders',
      'returns:view/admin',
      'returns:view/owner',
      'returns:view/staff_orders',
    ]);
  });

  it('the lines of an order carry allows_return as a historical value of their product (T0.1)', async () => {
    const { order, undo } = await deliveredOrder();
    const lines = await db.query<{ allows_return: number }>(
      'SELECT allows_return FROM order_items WHERE order_id = ?',
      [order.id]
    );
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((line) => Number(line.allows_return) === 1)).toBe(true);
    await undo();
  });

  it('a line keeps the allows_return it sold with, whatever the product says later (FC 073 T2.5)', async () => {
    const { order, item, undo } = await deliveredOrder();
    const [{ product_id: productId }] = await db.query<{ product_id: number }>(
      'SELECT product_id FROM order_items WHERE order_id = ? ORDER BY id LIMIT 1',
      [order.id]
    );
    const linesOf = async () =>
      (await findOrder(db, order.order_number))?.order.lines ?? [];
    expect(await linesOf()).toMatchObject([
      { sku: item.sku, allowsReturn: true, returnedQuantity: 0 },
    ]);
    // The product becomes a final sale: the line already sold still allows the return.
    const closed = await db.transaction((tx) =>
      updateProduct(tx, Number(productId), { allowsReturn: false })
    );
    if (typeof closed === 'string' || 'refusal' in closed)
      throw new Error(JSON.stringify(closed));
    expect(closed.after.allowsReturn).toBe(false);
    expect((await linesOf())[0]).toMatchObject({ allowsReturn: true });
    // And the other way round: a line sold as a final sale stays one when the product reopens.
    await db.query(
      'UPDATE order_items SET allows_return = 0 WHERE order_id = ?',
      [order.id]
    );
    const reopened = await db.transaction((tx) =>
      updateProduct(tx, Number(productId), { allowsReturn: true })
    );
    if (typeof reopened === 'string') throw new Error(reopened);
    expect((await linesOf())[0]).toMatchObject({ allowsReturn: false });
    await db.query(
      'UPDATE order_items SET allows_return = 1 WHERE order_id = ?',
      [order.id]
    );
    await undo();
  });

  it('the order read counts the units any request already asked for each line (FC 073 F0)', async () => {
    const { buyer, order, item, undo } = await deliveredOrder();
    const asked = await db.transaction((tx) =>
      requestReturn(
        tx,
        {
          orderNumber: order.order_number,
          userId: buyer,
          request: {
            items: [{ sku: item.sku, quantity: 1 }],
            reason: 'CHANGED_MIND',
          },
          now: new Date(),
        },
        { userId: buyer, ip: null }
      )
    );
    if (typeof asked === 'string') throw new Error(asked);
    const [line] = (await findOrder(db, order.order_number))?.order.lines ?? [];
    expect(line).toMatchObject({
      sku: item.sku,
      quantity: Number(item.quantity),
      returnedQuantity: 1,
    });
    await undo();
  });

  it('a final sale comes back for a change of mind only online and within five business days, and for a defect always (FC 142 T1.1)', async () => {
    const { buyer, order, item, undo } = await deliveredOrder();
    await db.query(
      'UPDATE order_items SET allows_return = 0 WHERE order_id = ?',
      [order.id]
    );
    const ask = async (
      channel: 'online' | 'pos',
      daysAgo: number,
      reason: 'DEFECT' | 'CHANGED_MIND'
    ) => {
      const now = new Date();
      await db.query(
        'UPDATE orders SET channel = ?, delivered_at = ? WHERE id = ?',
        [channel, new Date(now.getTime() - daysAgo * 86_400_000), order.id]
      );
      const read = await findOrder(db, order.order_number);
      expect(read?.order.channel).toBe(channel);
      const answer = await db.transaction((tx) =>
        requestReturn(
          tx,
          {
            orderNumber: order.order_number,
            userId: buyer,
            request: { items: [{ sku: item.sku, quantity: 1 }], reason },
            now,
          },
          { userId: buyer, ip: null }
        )
      );
      if (typeof answer === 'string') return answer;
      expect(answer.restockForbidden).toBe(true);
      await db.query('DELETE FROM order_return_items WHERE return_id = ?', [
        answer.id,
      ]);
      await db.query('DELETE FROM order_returns WHERE id = ?', [answer.id]);
      return 'TAKEN_BACK';
    };
    const refused = 'PRODUCT_NON_RETURNABLE_REJECT';
    // Five business days take at least 5 natural days and, with every holiday, never 20.
    expect(await ask('online', 1, 'CHANGED_MIND')).toBe('TAKEN_BACK');
    expect(await ask('online', 20, 'CHANGED_MIND')).toBe(refused);
    expect(await ask('pos', 1, 'CHANGED_MIND')).toBe(refused);
    expect(await ask('pos', 20, 'DEFECT')).toBe('TAKEN_BACK');
    expect(await ask('online', 31, 'DEFECT')).toBe('WINDOW_EXPIRED_REJECT');
    await db.query("UPDATE orders SET channel = 'online' WHERE id = ?", [
      order.id,
    ]);
    await db.query(
      'UPDATE order_items SET allows_return = 1 WHERE order_id = ?',
      [order.id]
    );
    await undo();
  });

  it('the database refuses the same user as preparer and confirmer, and a prepared request without its amount (T2.1)', async () => {
    const { buyer, order, undo } = await deliveredOrder();
    await expect(
      db.query(
        "INSERT INTO order_returns (location_id, order_id, status, reason, refund_mxn_cents, restock, prepared_by, confirmed_by, prepared_at, confirmed_at) VALUES ((SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 'REFUNDING', 'DEFECT', 100, 1, ?, ?, NOW(), NOW())",
        [order.id, buyer, buyer]
      )
    ).rejects.toThrow('ck_order_returns_dual');
    await expect(
      db.query(
        "INSERT INTO order_returns (location_id, order_id, status, reason) VALUES ((SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 'PREPARED', 'DEFECT')",
        [order.id]
      )
    ).rejects.toThrow('ck_order_returns_prepared');
    await undo();
  });

  it('the buyer reads their own returns and only what is theirs to read (FC 134 T1.1)', async () => {
    const { buyer, order, item, undo } = await deliveredOrder();
    const other = await user('returns.other@example.test', 'Otra compradora');
    const staff = await user('returns.staff@example.test', 'Mostrador');
    const second = await user('returns.second@example.test', 'Confirma');
    const [line] = await db.query<{ id: number }>(
      'SELECT id FROM order_items WHERE order_id = ? ORDER BY id LIMIT 1',
      [order.id]
    );
    /** One request as the stages leave it; `at` is its minute, and two share one. */
    const insert = async (
      status: string,
      reason: string,
      by: string | null,
      at: number,
      confirmed: boolean
    ) => {
      const prepared = status !== 'REQUESTED';
      const when = new Date(Date.UTC(2026, 11, 1, 12, at));
      const answer = await db.query(
        'INSERT INTO order_returns (location_id, order_id, status, reason, comment, requested_by, refund_mxn_cents, restock, prepared_by, prepared_at, confirmed_by, confirmed_at, created_at) VALUES ((SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          order.id,
          status,
          reason,
          `nota de ${status}`,
          by,
          prepared ? 100 : null,
          prepared ? 0 : null,
          prepared ? staff : null,
          prepared ? when : null,
          confirmed ? second : null,
          confirmed ? when : null,
          when,
        ]
      );
      return Number((answer as unknown as { insertId: number }).insertId);
    };
    const asked = await insert('REQUESTED', 'DEFECT', buyer, 1, false);
    await db.query(
      'INSERT INTO order_return_items (return_id, order_item_id, quantity) VALUES (?, ?, 1)',
      [asked, line.id]
    );
    const counter = await insert('PREPARED', 'CHANGED_MIND', staff, 2, false);
    const paying = await insert('REFUNDING', 'DEFECT', buyer, 2, true);
    const late = await insert('REFUNDED', 'LATE_PAYMENT', null, 3, true);

    const read = (
      userId: string,
      over: Partial<Parameters<typeof listBuyerReturns>[1]> = {}
    ) =>
      listBuyerReturns(db, {
        userId,
        status: null,
        limit: 50,
        cursor: null,
        ...over,
      });
    const mine = await read(buyer);
    // Newest first, the id breaking the tie; who wrote the comment and the stage decide the rest.
    expect(
      mine.items.map((row) => [row.id, row.comment, row.refundMxnCents])
    ).toEqual([
      [late, null, 100],
      [paying, 'nota de REFUNDING', 100],
      [counter, null, null],
      [asked, 'nota de REQUESTED', null],
    ]);
    expect(mine.items.map((row) => row.items)).toEqual([
      [],
      [],
      [],
      [{ sku: item.sku, quantity: 1 }],
    ]);
    expect(() => buyerReturnListSchema.parse(mine)).not.toThrow();
    expect(mine.items[0]).not.toHaveProperty('preparedAt');
    const oneByOne = await walk<
      (typeof mine.items)[number],
      { t: string; i: number }
    >((cursor) => read(buyer, { limit: 1, cursor }));
    expect(oneByOne).toEqual(mine.items);
    const prepared = await read(buyer, { status: 'PREPARED' });
    expect(prepared.items.map((row) => row.id)).toEqual([counter]);

    // A01: neither another account nor the staff who received it finds it here.
    expect((await read(other)).items).toEqual([]);
    expect((await read(staff)).items).toEqual([]);
    await db.query('UPDATE orders SET blocked_at = NOW() WHERE id = ?', [
      order.id,
    ]);
    expect((await read(buyer)).items).toEqual([]);
    await db.query('UPDATE orders SET blocked_at = NULL WHERE id = ?', [
      order.id,
    ]);

    // The plan (EXPLAIN): the buyer's orders by their index, and the returns by their order's.
    const seen: { sql: string; params: unknown[] }[] = [];
    const spy = {
      ...db,
      query: async <T>(sql: string, params?: unknown[]) => {
        seen.push({ sql, params: params ?? [] });
        return db.query<T>(sql, params);
      },
    } as typeof db;
    await listBuyerReturns(spy, {
      userId: buyer,
      status: null,
      limit: 20,
      cursor: null,
    });
    expect(seen).toHaveLength(2);
    const plan = await db.query<{
      table: string;
      possible_keys: string | null;
    }>(`EXPLAIN ${seen[0].sql}`, seen[0].params);
    const keysOf = (table: string) =>
      plan.find((row) => row.table === table)?.possible_keys ?? '';
    expect(keysOf('o')).toContain('ix_orders_user_created_id');
    expect(keysOf('r')).toContain('ix_order_returns_order');
    await undo();
  });

  it('the copy of personal data takes the returns of the owner, never those a clerk received (FC 136 T1.1 to T1.4)', async () => {
    const { buyer, order, undo } = await deliveredOrder();
    const clerk = await user('returns.clerk@example.test', 'Caja');
    const lead = await user('returns.lead@example.test', 'Encargada');
    const second = await user('returns.second@example.test', 'Confirma');
    const copyOf = async (userId: string) =>
      (
        await exportAccount(
          db,
          payments.checkout?.piiKey as Buffer,
          userId,
          new Date()
        )
      ).returns;
    const opensOf = async (userId: string) =>
      (await pendingOperations(db, userId)).hasOpenReturns;

    // Asked for by the buyer: theirs, and no staff work.
    const answer = await db.query(
      "INSERT INTO order_returns (location_id, order_id, status, reason, comment, requested_by) VALUES ((SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 'REQUESTED', 'DEFECT', 'La costura vino abierta', ?)",
      [order.id, buyer]
    );
    const { insertId } = answer as unknown as { insertId: number };
    expect(await copyOf(buyer)).toMatchObject([
      { comment: 'La costura vino abierta', refundMxnCents: null },
    ]);
    expect(await opensOf(buyer)).toBe(true);
    expect(await hasStaffHistory(db, buyer)).toBe(false);
    expect(await hasStaffHistory(db, clerk)).toBe(false);

    // Received at the counter: still the buyer's, with the note and without who wrote it.
    await db.query(
      "UPDATE order_returns SET requested_by = ?, comment = 'Llegó sin caja' WHERE id = ?",
      [clerk, insertId]
    );
    const [mine] = await copyOf(buyer);
    expect(mine).toEqual({
      orderNumber: order.order_number,
      status: 'REQUESTED',
      reason: 'DEFECT',
      comment: 'Llegó sin caja',
      refundMxnCents: null,
      createdAt: expect.any(String),
    });
    expect(await opensOf(buyer)).toBe(true);
    expect(await hasStaffHistory(db, buyer)).toBe(false);
    // The clerk holds no staff role here, as someone who left the job.
    const foreign = async () => {
      expect(await copyOf(clerk)).toEqual([]);
      expect(await opensOf(clerk)).toBe(false);
      expect(await hasStaffHistory(db, clerk)).toBe(true);
    };
    await foreign();

    // The amount waits for the second person.
    await db.query(
      "UPDATE order_returns SET status = 'PREPARED', refund_mxn_cents = 100, restock = 0, prepared_by = ?, prepared_at = NOW() WHERE id = ?",
      [lead, insertId]
    );
    expect(await copyOf(buyer)).toMatchObject([
      { status: 'PREPARED', refundMxnCents: null },
    ]);
    for (const [status, open] of [
      ['REFUNDING', true],
      ['REFUNDED', false],
    ] as const) {
      await db.query(
        'UPDATE order_returns SET status = ?, confirmed_by = ?, confirmed_at = NOW() WHERE id = ?',
        [status, second, insertId]
      );
      expect(await copyOf(buyer)).toMatchObject([
        { status, refundMxnCents: 100 },
      ]);
      expect(await opensOf(buyer)).toBe(open);
      await foreign();
    }

    // The order of a guest has no owner: it is in nobody's copy, and still the clerk's work.
    await db.query('UPDATE orders SET user_id = NULL WHERE id = ?', [order.id]);
    await db.query(
      "UPDATE order_returns SET status = 'PREPARED', confirmed_by = NULL, confirmed_at = NULL WHERE id = ?",
      [insertId]
    );
    expect(await copyOf(buyer)).toEqual([]);
    await foreign();
    await undo();
  });

  it('a request goes from the buyer to the refund: four eyes, stock back, order REFUNDED, one notice (T1.1, T1.2, T2.2, T2.3, T2.4)', async () => {
    const { buyer, order, item, undo } = await deliveredOrder();
    const preparer = await user('returns.preparer@example.test', 'Vendedor');
    const confirmer = await user('returns.confirmer@example.test', 'Admin');
    const stockOf = async () =>
      Number(
        (
          await db.query<{ stock: number }>(
            'SELECT ls.stock FROM location_stock ls JOIN orders o ON o.location_id = ls.location_id JOIN order_items i ON i.order_id = o.id AND i.product_id = ls.product_id WHERE o.id = ? ORDER BY i.id LIMIT 1',
            [order.id]
          )
        )[0].stock
      );
    const before = await stockOf();
    const asked = await db.transaction((tx) =>
      requestReturn(
        tx,
        {
          orderNumber: order.order_number,
          userId: buyer,
          request: {
            items: [{ sku: item.sku, quantity: Number(item.quantity) }],
            reason: 'DEFECT',
          },
          now: new Date(),
        },
        { userId: buyer, ip: null }
      )
    );
    if (typeof asked === 'string') throw new Error(asked);
    expect(asked).toMatchObject({
      status: 'REQUESTED',
      items: [{ sku: item.sku }],
    });
    const board = await listReturns(db, {
      locationIds: [WEB],
      status: 'REQUESTED',
      includeBlocked: false,
      channel: null,
      limit: 50,
      cursor: null,
    });
    expect(board.items.map((row) => row.id)).toContain(asked.id);
    const boardOneByOne = await walk<
      (typeof board.items)[number],
      { t: string; i: number }
    >((cursor) =>
      listReturns(db, {
        locationIds: [WEB],
        status: 'REQUESTED',
        includeBlocked: false,
        channel: null,
        limit: 1,
        cursor,
      })
    );
    expect(boardOneByOne.map((row) => row.id)).toEqual(
      board.items.map((row) => row.id)
    );
    // FC 105 F2: the board finds the request by its order in lowercase, its reason in words, the
    // SKU of its line and its buyer, whose name the order keeps encrypted (T1.4).
    const [kept] = await db.query<{ customer_name_enc: Buffer }>(
      'SELECT customer_name_enc FROM orders WHERE id = ?',
      [order.id]
    );
    const buyerName = decryptPii(
      payments.checkout?.piiKey as Buffer,
      order.order_number,
      'customer_name',
      kept.customer_name_enc
    );
    const searched = async (
      q: string,
      lang?: 'es-MX' | 'en',
      channel: 'online' | 'pos' | null = null
    ) => {
      const search = orderSearchOf(q, lang, payments.checkout);
      return (
        await listReturns(
          db,
          {
            locationIds: [WEB],
            status: null,
            includeBlocked: false,
            channel,
            limit: 50,
            cursor: null,
          },
          search === null ? null : { ...search, lang }
        )
      ).items.map((row) => row.id);
    };
    expect(await searched(order.order_number.toLowerCase())).toContain(
      asked.id
    );
    expect(await searched('defectuoso', 'es-MX')).toContain(asked.id);
    expect(await searched(item.sku)).toContain(asked.id);
    expect(await searched(buyerName.split(' ')[0].toUpperCase())).toContain(
      asked.id
    );
    expect(await searched('solicitada', 'en')).not.toContain(asked.id);
    expect(await searched('zzz-nadie')).toEqual([]);
    // FC 105 F3b: the channel of the order, in words and as a filter.
    expect(await searched('tienda en línea', 'es-MX')).toContain(asked.id);
    expect(await searched('counter', 'en')).not.toContain(asked.id);
    expect(await searched(item.sku, undefined, 'online')).toContain(asked.id);
    expect(await searched(item.sku, undefined, 'pos')).not.toContain(asked.id);
    await db.query("UPDATE orders SET channel = 'pos' WHERE id = ?", [
      order.id,
    ]);
    expect(await searched('mostrador', 'es-MX')).toContain(asked.id);
    expect(await searched(item.sku, undefined, 'pos')).toContain(asked.id);
    await db.query("UPDATE orders SET channel = 'online' WHERE id = ?", [
      order.id,
    ]);
    const prepared = await db.transaction((tx) =>
      prepareReturn(
        tx,
        asked.id,
        {
          refundMxnCents: Number(order.total_mxn_cents),
          restock: true,
          processorRefundedCents: 0,
        },
        { userId: preparer, ip: null },
        new Date()
      )
    );
    expect(prepared).toMatchObject({ status: 'PREPARED' });
    const processors = {
      STRIPE: {
        createRefund: async () => ({ refundId: `re_itest_${asked.id}` }),
      } as unknown as PaymentProcessorPort,
    };
    const deps = { db, processors, now: () => new Date() };
    const manualReference = 'SPEI-ITEST';
    const self = await confirmReturn(
      deps,
      asked.id,
      { userId: preparer, canConfirm: true, manualReference },
      null
    );
    expect(self.status).toBe(403);
    const done = await confirmReturn(
      deps,
      asked.id,
      { userId: confirmer, canConfirm: true, manualReference },
      null
    );
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ status: 'REFUNDED' });
    const [{ status_id: orderStatus }] = await db.query<{ status_id: number }>(
      'SELECT status_id FROM orders WHERE id = ?',
      [order.id]
    );
    expect(Number(orderStatus)).toBe(5);
    expect(await stockOf()).toBe(before + Number(item.quantity));
    const [{ n: notices }] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM outbox_events WHERE event_type = 'RETURN_REFUNDED'"
    );
    expect(Number(notices)).toBe(1);
    const again = await confirmReturn(
      deps,
      asked.id,
      { userId: confirmer, canConfirm: true, manualReference },
      null
    );
    expect(again.status).toBe(200);
    const [{ n: afterAgain }] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM outbox_events WHERE event_type = 'RETURN_REFUNDED'"
    );
    expect(Number(afterAgain)).toBe(1);
    await db.query(
      'UPDATE location_stock ls JOIN order_items i ON i.product_id = ls.product_id SET ls.stock = ls.stock - i.quantity WHERE i.order_id = ?',
      [order.id]
    );
    await db.query('UPDATE orders SET status_id = 9 WHERE id = ?', [order.id]);
    await undo();
  });
});

describe('the staff, the roles and the matrix on real SQL (migration 018, staffUsers.ts, adminRoles.ts, FC 072 F0 F1, FC 089 F0)', () => {
  const OWNER_ROLES = ['owner', 'customer'];
  const ADMIN_ROLES = ['admin', 'customer'];
  const EMAIL = 'staff.itest@example.test';

  async function actors() {
    const [owner] = await db.query<{ id: string }>(
      "SELECT user_id AS id FROM user_roles WHERE role_id = 'owner' LIMIT 1"
    );
    const matrixOf = async (role: string) =>
      (
        await db.query<{ permission_id: string }>(
          'SELECT permission_id FROM role_permissions WHERE role_id = ?',
          [role]
        )
      ).map((row) => row.permission_id);
    const asOwner = {
      userId: owner.id,
      roles: OWNER_ROLES,
      permissions: await matrixOf('owner'),
      totpEnabled: true,
      ip: null,
    };
    // The administrator with the matrix the migrations give it, as its session reads it.
    const asAdmin = {
      userId: owner.id,
      roles: ADMIN_ROLES,
      permissions: await matrixOf('admin'),
      totpEnabled: true,
      ip: null,
    };
    // Someone of the staff below the administrators.
    const asSeller = {
      ...asAdmin,
      roles: ['staff_orders', 'customer'],
      permissions: await matrixOf('staff_orders'),
    };
    return { asOwner, asAdmin, asSeller };
  }

  async function cleanUp() {
    await db.query(
      'DELETE FROM user_roles WHERE user_id IN (SELECT id FROM users WHERE email = ?)',
      [EMAIL]
    );
    await db.query(
      'DELETE FROM password_reset_tokens WHERE user_id IN (SELECT id FROM users WHERE email = ?)',
      [EMAIL]
    );
    await db.query('DELETE FROM users WHERE email = ?', [EMAIL]);
    await db.query(
      "DELETE FROM role_permissions WHERE role_id IN ('itest_bodega', 'itest_apoyo', 'itest_reservado')"
    );
    await db.query(
      "DELETE FROM roles WHERE id IN ('itest_bodega', 'itest_apoyo', 'itest_reservado')"
    );
  }

  it('flags the system roles, names the seller and the support role, and opens the two permissions (T0.1)', async () => {
    const roles = await db.query<{
      id: string;
      name: string;
      is_system: number;
      assignable_by_admin: number;
    }>(
      "SELECT id, name, is_system, assignable_by_admin FROM roles WHERE id IN ('owner', 'customer', 'admin', 'staff_orders', 'staff_catalog') ORDER BY id"
    );
    expect(
      roles.map((row) => [
        row.id,
        row.name,
        Number(row.is_system),
        Number(row.assignable_by_admin),
      ])
    ).toEqual([
      ['admin', 'Administrador', 0, 0],
      ['customer', 'Cliente', 1, 0],
      ['owner', 'Dueño', 1, 0],
      ['staff_catalog', 'Staff · Catálogo', 0, 1],
      ['staff_orders', 'Vendedor', 0, 1],
    ]);
    const holders = await db.query<{ permission_id: string; n: number }>(
      "SELECT permission_id, COUNT(*) AS n FROM role_permissions WHERE permission_id IN ('roles:manage', 'sellers:manage') GROUP BY permission_id ORDER BY permission_id"
    );
    expect(holders.map((row) => [row.permission_id, Number(row.n)])).toEqual([
      ['roles:manage', 1],
      ['sellers:manage', 2],
    ]);
  });

  it('brings a seller into the staff, shows it to an administrator, and never lets an administrator reach the owner or an administrator (T1.1, T2.1, T2.2)', async () => {
    const { asOwner, asAdmin } = await actors();
    const created = await db.transaction((tx) =>
      createStaff(
        tx,
        {
          email: EMAIL,
          fullName: 'Prueba Personal',
          roles: ['staff_orders'],
          totpKey: Buffer.alloc(32, 7),
          now: new Date(),
        },
        asOwner
      )
    );
    if (typeof created === 'string') throw new Error(created);
    expect(created.roles).toEqual(['customer', 'staff_orders']);
    const forOwner = await listStaff(db, true);
    expect(forOwner[0].roles).toContain('owner');
    expect(forOwner.map((row) => row.email)).toContain(EMAIL);
    const forAdmin = await listStaff(db, false);
    expect(forAdmin.map((row) => row.email)).toContain(EMAIL);
    expect(forAdmin.some((row) => row.roles.includes('owner'))).toBe(false);
    expect(forAdmin.some((row) => row.roles.includes('admin'))).toBe(false);
    const [owner] = await db.query<{ id: string }>(
      "SELECT user_id AS id FROM user_roles WHERE role_id = 'owner' LIMIT 1"
    );
    await expect(
      db.transaction((tx) =>
        updateStaff(tx, { id: owner.id, isActive: false }, asAdmin)
      )
    ).resolves.toBe('OWNER_IMMUTABLE');
    await expect(
      db.transaction((tx) =>
        createStaff(
          tx,
          {
            email: 'other.itest@example.test',
            fullName: 'Otra Persona',
            roles: ['admin'],
            totpKey: Buffer.alloc(32, 7),
            now: new Date(),
          },
          asAdmin
        )
      )
    ).resolves.toBe('ADMIN_CANNOT_ELEVATE_ADMIN');
    const switchedOff = await db.transaction((tx) =>
      updateStaff(tx, { id: created.id, isActive: false }, asAdmin)
    );
    expect(switchedOff).toMatchObject({ isActive: false });
    const changed = await db.transaction((tx) =>
      updateStaff(tx, { id: created.id, roles: ['staff_catalog'] }, asOwner)
    );
    expect(changed).toMatchObject({ roles: ['customer', 'staff_catalog'] });
    // FC 131: the list says the stores of each person, as the table holds them.
    const works = await db.query<{ location_id: number }>(
      'SELECT location_id FROM user_locations WHERE user_id = ? ORDER BY location_id',
      [created.id]
    );
    const listed = await listStaff(db, true);
    expect(works.length).toBeGreaterThan(0);
    expect(listed.find(({ id }) => id === created.id)?.locationIds).toEqual(
      works.map((row) => Number(row.location_id))
    );
    await cleanUp();
  });

  it('invites with its own 24-hour mail and resends it spending the earlier link, on real SQL (FC 100 T0.1, T1.4, T2.1)', async () => {
    const { asOwner } = await actors();
    const key = Buffer.alloc(32, 7);
    const at = new Date('2026-12-11T18:00:00Z');
    const created = await db.transaction((tx) =>
      createStaff(
        tx,
        {
          email: EMAIL,
          fullName: 'Prueba Invitación',
          roles: ['staff_orders'],
          totpKey: key,
          now: at,
        },
        asOwner
      )
    );
    if (typeof created === 'string') throw new Error(created);
    const mails = () =>
      db.query<{ event_type: string; payload: string }>(
        'SELECT event_type, payload FROM outbox_events WHERE payload LIKE ? ORDER BY id',
        [`%${created.id}%`]
      );
    const links = () =>
      db.query<{ expires_at: Date; consumed_at: Date | null }>(
        'SELECT expires_at, consumed_at FROM password_reset_tokens WHERE user_id = ? ORDER BY id',
        [created.id]
      );
    const [invited] = await mails();
    expect(invited.event_type).toBe('STAFF_INVITED');
    expect(JSON.parse(invited.payload)).toMatchObject({
      roles: ['staff_orders'],
      existing: false,
    });
    const [first] = await links();
    expect(new Date(first.expires_at).getTime() - at.getTime()).toBe(
      24 * 60 * 60_000
    );
    const later = new Date(at.getTime() + 60 * 60_000);
    const resent = await db.transaction((tx) =>
      resendStaffInvite(
        tx,
        { id: created.id, totpKey: key, now: later },
        asOwner
      )
    );
    expect(resent).toMatchObject({ id: created.id, totpEnabled: false });
    const [spent, fresh] = await links();
    expect(spent.consumed_at).not.toBeNull();
    expect(fresh.consumed_at).toBeNull();
    const queued = await mails();
    expect(queued.map((row) => row.event_type)).toEqual([
      'STAFF_INVITED',
      'STAFF_INVITED',
    ]);
    const [audit] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'STAFF_INVITE_RESENT' AND entity_id = ?",
      [created.id]
    );
    expect(Number(audit.n)).toBe(1);
    // O4 on real SQL: once a reset is completed, the next invitation tells the person to sign in.
    await recordAuditForTest(created.id);
    await db.transaction((tx) =>
      resendStaffInvite(
        tx,
        { id: created.id, totpKey: key, now: later },
        asOwner
      )
    );
    expect(JSON.parse((await mails()).at(-1)?.payload ?? '{}')).toMatchObject({
      existing: true,
    });
    await db.query('DELETE FROM outbox_events WHERE payload LIKE ?', [
      `%${created.id}%`,
    ]);
    await db.query(
      "DELETE FROM audit_log WHERE entity_type = 'users' AND entity_id = ?",
      [created.id]
    );
    await cleanUp();
  });

  /** The entry a completed reset leaves, as passwordResets.completeReset writes it. */
  async function recordAuditForTest(userId: string) {
    await db.query(
      "INSERT INTO audit_log (user_id, action, entity_type, entity_id, before_state, after_state, ip_address) VALUES (?, 'PASSWORD_RESET', 'users', ?, NULL, ?, NULL)",
      [userId, userId, JSON.stringify({ sessionsRevoked: true })]
    );
  }

  it('lets the owner create and edit a role of support, keeps the matrix inside its rules and the system roles untouched (T1.2, T2.7)', async () => {
    const { asOwner, asSeller } = await actors();
    const made = await db.transaction((tx) =>
      createRole(
        tx,
        {
          id: 'itest_bodega',
          name: 'Bodega',
          permissions: ['account:self', 'orders:read'],
          assignableByAdmin: true,
        },
        asOwner
      )
    );
    expect(made).toMatchObject({
      id: 'itest_bodega',
      permissions: ['account:self', 'orders:read'],
      isSystem: false,
    });
    const edited = await db.transaction((tx) =>
      patchRole(
        tx,
        'itest_bodega',
        { permissions: ['account:self', 'orders:manage'], isActive: false },
        asOwner
      )
    );
    expect(edited).toMatchObject({
      permissions: ['account:self', 'orders:manage'],
      isActive: false,
    });
    await expect(
      db.transaction((tx) =>
        patchRole(
          tx,
          'itest_bodega',
          { permissions: ['account:self', 'roles:manage'] },
          asOwner
        )
      )
    ).resolves.toBe('MATRIX_INVARIANT_VIOLATED');
    await expect(
      db.transaction((tx) => patchRole(tx, 'owner', { name: 'Otro' }, asOwner))
    ).resolves.toBe('SYSTEM_ROLE_PROTECTED');
    await expect(
      db.transaction((tx) =>
        patchRole(tx, 'itest_bodega', { name: 'Otro' }, asSeller)
      )
    ).resolves.toBe('OWNER_ONLY_FORBIDDEN');
    const { items, catalog } = await listRoles(db);
    expect(items.find((role) => role.id === 'owner')?.permissions).toEqual(
      catalog
    );
    await cleanUp();
  });

  it('lets an administrator create a role below it, edit it and give it, and refuses every reach upwards without writing (FC 089 T1.1–T1.3)', async () => {
    const { asOwner, asAdmin } = await actors();
    const snapshot = () =>
      db.query<{ id: string; is_active: number; permissions: string }>(
        "SELECT r.id, r.is_active, r.assignable_by_admin, GROUP_CONCAT(rp.permission_id ORDER BY rp.permission_id) AS permissions FROM roles r LEFT JOIN role_permissions rp ON rp.role_id = r.id WHERE r.id IN ('owner', 'admin', 'staff_orders', 'itest_apoyo', 'itest_reservado') GROUP BY r.id, r.is_active, r.assignable_by_admin ORDER BY r.id"
      );
    const made = await db.transaction((tx) =>
      createRole(
        tx,
        {
          id: 'itest_apoyo',
          name: 'Apoyo',
          permissions: ['account:self', 'orders:read'],
          assignableByAdmin: true,
        },
        asAdmin
      )
    );
    expect(made).toMatchObject({ id: 'itest_apoyo', assignableByAdmin: true });
    const edited = await db.transaction((tx) =>
      patchRole(
        tx,
        'itest_apoyo',
        { permissions: ['account:self', 'orders:read', 'orders:manage'] },
        asAdmin
      )
    );
    expect(edited).toMatchObject({
      permissions: ['account:self', 'orders:manage', 'orders:read'],
    });
    const [audit] = await db.query<{ after_state: string }>(
      "SELECT after_state FROM audit_log WHERE action = 'ROLE_UPDATED' AND entity_id = 'itest_apoyo' ORDER BY id DESC LIMIT 1"
    );
    expect(JSON.parse(audit.after_state)).toMatchObject({ actorRole: 'admin' });
    const given = await db.transaction((tx) =>
      createStaff(
        tx,
        {
          email: EMAIL,
          fullName: 'Prueba Apoyo',
          roles: ['itest_apoyo'],
          totpKey: Buffer.alloc(32, 7),
          now: new Date(),
        },
        asAdmin
      )
    );
    expect(given).toMatchObject({ roles: ['customer', 'itest_apoyo'] });
    // The owner makes a role no administrator may give.
    await db.transaction((tx) =>
      createRole(
        tx,
        {
          id: 'itest_reservado',
          name: 'Reservado',
          permissions: ['account:self', 'orders:read'],
          assignableByAdmin: false,
        },
        asOwner
      )
    );
    const before = await snapshot();
    const refusals = await Promise.all([
      db.transaction((tx) =>
        patchRole(
          tx,
          'itest_apoyo',
          { permissions: ['account:self', 'users:manage'] },
          asAdmin
        )
      ),
      db.transaction((tx) =>
        patchRole(
          tx,
          'itest_apoyo',
          { permissions: ['account:self', 'roles:manage'] },
          asAdmin
        )
      ),
      db.transaction((tx) => patchRole(tx, 'admin', { name: 'Otro' }, asAdmin)),
      db.transaction((tx) =>
        patchRole(tx, 'itest_reservado', { isActive: false }, asAdmin)
      ),
      db.transaction((tx) => patchRole(tx, 'owner', { name: 'Otro' }, asAdmin)),
      db.transaction((tx) =>
        updateStaff(
          tx,
          { id: (given as { id: string }).id, roles: ['itest_reservado'] },
          asAdmin
        )
      ),
    ]);
    expect(refusals).toEqual([
      'PERMISSION_ESCALATION_FORBIDDEN',
      'PERMISSION_ESCALATION_FORBIDDEN',
      'ADMIN_SCOPE_FORBIDDEN',
      'ADMIN_SCOPE_FORBIDDEN',
      'SYSTEM_ROLE_PROTECTED',
      'ADMIN_CANNOT_ELEVATE_ADMIN',
    ]);
    expect(await snapshot()).toEqual(before);
    // The owner keeps every power of FC 072 over the same role.
    await expect(
      db.transaction((tx) =>
        patchRole(tx, 'itest_reservado', { isActive: false }, asOwner)
      )
    ).resolves.toMatchObject({ isActive: false });
    await cleanUp();
  });
});

describe('the tickets of the payments mode switch on real SQL (migration 019, FC 075 F0 F2)', () => {
  it('refuses a consumed row without its confirmation, and a value outside its list', async () => {
    const [user] = await db.query<{ id: string }>(
      'SELECT id FROM users ORDER BY created_at LIMIT 1'
    );
    const insert = (target: string, status: string) =>
      db.query(
        'INSERT INTO payments_mode_tickets (challenge_id, target_mode, requested_by, reason, expires_at, status) VALUES (?, ?, ?, ?, NOW(), ?)',
        [`itest-${target}-${status}`, target, user.id, 'itest', status]
      );
    await expect(insert('live', 'CONSUMED')).rejects.toThrow(
      'ck_payments_mode_tickets_consumed'
    );
    await expect(insert('prod', 'PENDING')).rejects.toThrow(
      'ck_payments_mode_tickets_target'
    );
    await expect(insert('live', 'DONE')).rejects.toThrow(
      'ck_payments_mode_tickets_status'
    );
  });

  it('lets live start only while the latest consumed approval is live, and activates it once', async () => {
    const [user] = await db.query<{ id: string }>(
      'SELECT id FROM users ORDER BY created_at LIMIT 1'
    );
    const consumed = (challenge: string, target: string, minutesAgo: number) =>
      db.query(
        "INSERT INTO payments_mode_tickets (challenge_id, target_mode, requested_by, reason, expires_at, status, consumed_at, confirmed_by, approval_expires_at) VALUES (?, ?, ?, 'itest', NOW(), 'CONSUMED', DATE_SUB(NOW(), INTERVAL ? MINUTE), ?, DATE_ADD(NOW(), INTERVAL 1 DAY))",
        [challenge, target, user.id, minutesAgo, user.id]
      );
    await expect(
      assertPaymentsModeApproved(db, 'live', new Date())
    ).rejects.toThrow('is not live');
    await consumed('itest-live', 'live', 10);
    await assertPaymentsModeApproved(db, 'live', new Date());
    const [row] = await db.query<{ activated_at: Date | null }>(
      "SELECT activated_at FROM payments_mode_tickets WHERE challenge_id = 'itest-live'"
    );
    expect(row.activated_at).not.toBeNull();
    await consumed('itest-sandbox', 'sandbox', 1);
    await expect(
      assertPaymentsModeApproved(db, 'live', new Date())
    ).rejects.toThrow('is not live');
    await db.query(
      "DELETE FROM payments_mode_tickets WHERE challenge_id LIKE 'itest%'"
    );
  });

  it('reads the history by name and the approval waiting, without the challenge (FC 099 T2.1)', async () => {
    const [user] = await db.query<{ id: string; full_name: string }>(
      'SELECT id, full_name FROM users ORDER BY created_at LIMIT 1'
    );
    await db.query(
      "INSERT INTO payments_mode_tickets (challenge_id, target_mode, requested_by, reason, expires_at, status, consumed_at, confirmed_by, approval_expires_at) VALUES ('itest-099-live', 'live', ?, 'itest 099', NOW(), 'CONSUMED', UTC_TIMESTAMP(), ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY))",
      [user.id, user.id]
    );
    await db.query(
      "INSERT INTO payments_mode_tickets (challenge_id, target_mode, requested_by, reason, expires_at) VALUES ('itest-099-pending', 'live', ?, 'itest 099', DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE))",
      [user.id]
    );
    try {
      const history = await readModeHistory(db, 'sandbox', new Date());
      expect(history.pendingDeployment).toMatchObject({ targetMode: 'live' });
      const [pending, approved] = history.tickets;
      expect(pending).toMatchObject({
        status: 'PENDING',
        reason: 'itest 099',
        requestedBy: user.full_name,
        confirmedBy: null,
        consumedAt: null,
      });
      expect(approved).toMatchObject({
        status: 'CONSUMED',
        requestedBy: user.full_name,
        confirmedBy: user.full_name,
        activatedAt: null,
      });
      expect(JSON.stringify(history)).not.toContain('itest-099-');
      // Live already runs that mode: nothing waits for a redeploy.
      await expect(
        readModeHistory(db, 'live', new Date())
      ).resolves.toMatchObject({ pendingDeployment: null });
    } finally {
      await db.query(
        "DELETE FROM payments_mode_tickets WHERE challenge_id LIKE 'itest-099-%'"
      );
    }
  });
});

describe('the point of sale on real SQL (migration 020, FC 076)', () => {
  const secrets = {
    piiKey: Buffer.alloc(32, 1),
    emailPepper: 'e'.repeat(32),
    tokenPepper: 't'.repeat(32),
  };

  it('sells from the shared stock and pays a return back from the drawer, with one open shift at a time', async () => {
    const users = await db.query<{ id: string }>(
      'SELECT id FROM users ORDER BY created_at LIMIT 2'
    );
    const [cashier, confirmer] = [users[0].id, users[1].id];
    const actor = {
      userId: cashier,
      roles: ['owner'],
      supervisor: true,
      ip: null,
    };
    const [product] = await db.query<{
      id: number;
      sku: string;
      stock: number;
      reserved_stock: number;
    }>(
      'SELECT p.id, p.sku, ls.stock, ls.reserved_stock FROM products p JOIN location_stock ls ON ls.product_id = p.id WHERE p.is_active = 1 AND ls.stock - ls.reserved_stock >= 1 ORDER BY p.id LIMIT 1'
    );
    const stockOf = async () =>
      (
        await db.query<{ stock: number; reserved_stock: number }>(
          'SELECT stock, reserved_stock FROM location_stock WHERE product_id = ?',
          [product.id]
        )
      )[0];

    const shift = await db.transaction((tx) =>
      openShift(tx, WEB, 100000, actor)
    );
    if (typeof shift === 'string') throw new Error(shift);
    await expect(
      db.transaction((tx) => openShift(tx, WEB, 1, actor))
    ).resolves.toBe('POS_SHIFT_ALREADY_OPEN');
    const listed = await posProducts(db, WEB, product.sku);
    expect(listed.items.map((item) => item.sku)).toContain(product.sku);

    const sale = await db.transaction((tx) =>
      sellAtCounter(
        tx,
        {
          items: [{ sku: product.sku, quantity: 1 }],
          payment: { method: 'POS_CASH', tenderedMxnCents: 100_000_000 },
        },
        {
          locationId: WEB,
          actor,
          secrets,
          mode: 'sandbox',
          now: new Date(),
        }
      )
    );
    if (typeof sale === 'string') throw new Error(sale);
    const after = await stockOf();
    expect(Number(after.stock)).toBe(Number(product.stock) - 1);
    expect(Number(after.reserved_stock)).toBe(Number(product.reserved_stock));
    const found = await findOrder(db, sale.orderNumber);
    expect(found?.order).toMatchObject({
      status: 'PAID',
      fulfillment: 'DELIVERED',
      method: 'POS_CASH',
    });
    const receipt = await posReceipt(db, sale.orderNumber, 58);
    expect(receipt?.lines.join(' ')).toContain(sale.orderNumber);

    // FC 077 F2: the counter sale has no account, so the staff asks for its invoice.
    const fiscal = {
      piiKey: secrets.piiKey,
      emailPepper: secrets.emailPepper,
    };
    const ask = () =>
      db.transaction((tx) =>
        requestInvoice(
          tx,
          {
            orderNumber: sale.orderNumber,
            ownerId: null,
            data: {
              rfc: 'XAXX010101000',
              legalName: 'LA ROSA',
              taxSystem: '612',
              postalCode: '98612',
              cfdiUse: 'G03',
              emailForInvoice: 'ana@example.test',
            },
            now: new Date(),
          },
          { secrets: fiscal, userId: cashier, ip: '127.0.0.1' }
        )
      );
    const filed = await ask();
    if (typeof filed === 'string') throw new Error(filed);
    expect(await ask()).toBe('INVOICE_ALREADY_EXISTS_REJECT');
    const queue = await listInvoiceRequests(db, fiscal.piiKey, {
      status: 'PENDING',
      search: sale.orderNumber,
      includeBlocked: false,
      limit: 50,
      cursor: null,
    });
    expect(queue.items).toHaveLength(1);
    expect(queue.hasMore).toBe(false);
    expect(queue.items[0]).toMatchObject({
      id: filed.id,
      invoicableMxnCents: sale.totalMxnCents,
      legalName: 'LA ROSA',
      email: 'ana@example.test',
    });
    // FC 105 F2: the words find it by any field it shows, in SQL or decrypted in memory.
    const searched = async (q: string, lang?: 'es-MX' | 'en') =>
      (
        await listInvoiceRequests(db, fiscal.piiKey, {
          includeBlocked: false,
          limit: 100,
          cursor: null,
          q,
          lang,
        })
      ).items.map((item) => item.id);
    for (const [q, lang] of [
      [sale.orderNumber.toLowerCase(), undefined],
      ['xaxx0101', undefined],
      ['en espera', 'es-MX'],
      ['gastos en general', 'es-MX'],
      ['la rosa', undefined],
      ['98612', undefined],
      ['ANA@EXAMPLE', undefined],
    ] as const) {
      expect(await searched(q, lang)).toContain(filed.id);
    }
    expect(await searched('en espera', 'en')).not.toContain(filed.id);
    expect(await searched('zzz-nadie')).toEqual([]);
    expect(await orderInvoiceState(db, sale.orderNumber, cashier)).toBeNull();

    // FC 077 F3: the upload with both files, the download, the cancellation and a new request.
    const actor077 = { userId: cashier, ip: '127.0.0.1' };
    const document = `<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Total="${(sale.totalMxnCents / 100).toFixed(2)}"><cfdi:Emisor Rfc="YEK010101AB1"/><cfdi:Receptor Rfc="XAXX010101000"/><cfdi:Complemento><tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="1.1" UUID="6F1C2A3B-4D5E-4F60-8A9B-0C1D2E3F4A5B" FechaTimbrado="2026-11-27T10:15:00"/></cfdi:Complemento></cfdi:Comprobante>`;
    const files = {
      xmlBase64: Buffer.from(document).toString('base64'),
      pdfBase64: Buffer.from('%PDF-1.7 prueba').toString('base64'),
    };
    const send = (id: number) =>
      db.transaction((tx) =>
        uploadInvoice(tx, id, files, {
          storeRfc: 'YEK010101AB1',
          actor: actor077,
        })
      );
    expect(await send(filed.id)).toMatchObject({ status: 'COMPLETED' });
    const kept = await readInvoiceFile(
      db,
      sale.orderNumber,
      'xml',
      null,
      false
    );
    expect(kept?.data.toString()).toBe(document);
    expect(
      await readInvoiceFile(db, sale.orderNumber, 'pdf', cashier, false)
    ).toBeNull();
    await db.transaction((tx) =>
      closeInvoiceRequest(tx, filed.id, {
        to: 'CANCELLED',
        reason: 'Datos equivocados',
        now: new Date(),
        actor: actor077,
      })
    );
    expect(
      await readInvoiceFile(db, sale.orderNumber, 'pdf', null, false)
    ).toBeNull();
    // A new request is possible, and the folio of the cancelled one is never taken again.
    const again = await ask();
    if (typeof again === 'string') throw new Error(again);
    expect(await send(again.id)).toBe('INVALID_OR_DUPLICATE_UUID_REJECT');
    await db.query(
      "DELETE FROM outbox_events WHERE event_type = 'INVOICE_DELIVERED'"
    );
    await db.query('DELETE FROM order_invoices WHERE invoice_request_id = ?', [
      filed.id,
    ]);
    await db.query('DELETE FROM invoice_requests WHERE id IN (?, ?)', [
      filed.id,
      again.id,
    ]);

    const asked = await db.transaction((tx) =>
      requestReturn(
        tx,
        {
          orderNumber: sale.orderNumber,
          userId: cashier,
          request: {
            items: [{ sku: product.sku, quantity: 1 }],
            reason: 'DEFECT',
          },
          now: new Date(),
          counterLocationId: WEB,
        },
        { userId: cashier, ip: null }
      )
    );
    if (typeof asked === 'string') throw new Error(asked);
    await db.transaction((tx) =>
      prepareReturn(
        tx,
        asked.id,
        {
          refundMxnCents: sale.totalMxnCents,
          restock: true,
          processorRefundedCents: 0,
        },
        { userId: cashier, ip: null },
        new Date()
      )
    );
    const done = await confirmReturn(
      { db, processors: {}, now: () => new Date() },
      asked.id,
      {
        userId: confirmer,
        canConfirm: true,
        manualReference: null,
        refundMethod: 'CASH',
      },
      null
    );
    expect(done.status).toBe(200);
    expect(Number((await stockOf()).stock)).toBe(Number(product.stock));
    const closed = await db.transaction((tx) =>
      closeShift(
        tx,
        shift.id,
        { countedCashMxnCents: 100000 },
        actor,
        new Date()
      )
    );
    expect(closed).toMatchObject({ differenceMxnCents: 0 });

    await db.query('DELETE FROM pos_cash_movements WHERE shift_id = ?', [
      shift.id,
    ]);
    await db.query(
      'DELETE ri FROM order_return_items ri JOIN order_returns r ON r.id = ri.return_id JOIN orders o ON o.id = r.order_id WHERE o.order_number = ?',
      [sale.orderNumber]
    );
    await db.query(
      'DELETE r FROM order_returns r JOIN orders o ON o.id = r.order_id WHERE o.order_number = ?',
      [sale.orderNumber]
    );
    await db.query(
      'DELETE i FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.order_number = ?',
      [sale.orderNumber]
    );
    await db.query('DELETE FROM orders WHERE order_number = ?', [
      sale.orderNumber,
    ]);
    await db.query('DELETE FROM pos_shifts WHERE id = ?', [shift.id]);
  });

  it('gives a sale charged on the terminal back whole, and in cash only with its proof (FC 126, migration 038)', async () => {
    const users = await db.query<{ id: string }>(
      'SELECT id FROM users ORDER BY created_at LIMIT 2'
    );
    const [cashier, confirmer] = [users[0].id, users[1].id];
    const actor = {
      userId: cashier,
      roles: ['owner'],
      supervisor: true,
      ip: null,
    };
    const [product] = await db.query<{ sku: string }>(
      'SELECT p.sku FROM products p JOIN location_stock ls ON ls.product_id = p.id WHERE p.is_active = 1 AND ls.stock - ls.reserved_stock >= 2 ORDER BY p.id LIMIT 1'
    );
    const [listed] = (await posProducts(db, WEB, product.sku)).items;
    const shift = await db.transaction((tx) =>
      openShift(tx, WEB, 50_000_000, actor)
    );
    if (typeof shift === 'string') throw new Error(shift);
    const sale = await db.transaction((tx) =>
      sellAtCounter(
        tx,
        {
          items: [{ sku: product.sku, quantity: 2 }],
          payment: {
            method: 'POS_CARD_MANUAL',
            terminalAuthCode: '123456',
            cardLastFour: '4242',
            cardBrand: 'VISA',
            voucherFolio: 'F-038',
            confirmedAmountMxnCents: listed.priceMxnCents * 2,
          },
        },
        {
          locationId: WEB,
          actor,
          secrets,
          mode: 'sandbox',
          now: new Date(),
        }
      )
    );
    if (typeof sale === 'string') throw new Error(sale);
    const { orderNumber, totalMxnCents } = sale;
    // A final sale: only a defect gives it back (T1.4).
    await db.query(
      'UPDATE order_items i JOIN orders o ON o.id = i.order_id SET i.allows_return = 0 WHERE o.order_number = ?',
      [orderNumber]
    );
    const ask = (quantity: number, reason: 'DEFECT' | 'CHANGED_MIND') =>
      db.transaction((tx) =>
        requestReturn(
          tx,
          {
            orderNumber,
            userId: cashier,
            request: { items: [{ sku: product.sku, quantity }], reason },
            now: new Date(),
            counterLocationId: WEB,
          },
          { userId: cashier, ip: null }
        )
      );
    expect(await ask(2, 'CHANGED_MIND')).toBe('PRODUCT_NON_RETURNABLE_REJECT');
    expect(await ask(1, 'DEFECT')).toBe('TERMINAL_PARTIAL_RETURN_FORBIDDEN');
    const asked = await ask(2, 'DEFECT');
    if (typeof asked === 'string') throw new Error(asked);
    expect(asked).toMatchObject({
      expectedRefundMethod: 'TERMINAL',
      fullOrderOnly: true,
      orderTotalMxnCents: totalMxnCents,
    });
    expect(await ask(2, 'DEFECT')).toBe('TERMINAL_PARTIAL_RETURN_FORBIDDEN');

    const prepare = (refundMxnCents: number, restock = false) =>
      db.transaction((tx) =>
        prepareReturn(
          tx,
          asked.id,
          { refundMxnCents, restock, processorRefundedCents: 0 },
          { userId: cashier, ip: null },
          new Date()
        )
      );
    expect(await prepare(totalMxnCents - 1)).toBe(
      'TERMINAL_PARTIAL_RETURN_FORBIDDEN'
    );
    // FC 142 T1.2: the refund goes on, but a final sale never returns to the shelf by itself.
    expect(asked.restockForbidden).toBe(true);
    expect(await prepare(totalMxnCents, true)).toBe(
      'FINAL_SALE_RESTOCK_FORBIDDEN'
    );
    expect(await prepare(totalMxnCents)).toMatchObject({
      status: 'PREPARED',
      restock: false,
    });

    const signedReceiptFolio = `EXCEP-${orderNumber}-${asked.id}`;
    const confirm = (enabled: boolean | null) =>
      confirmReturn(
        { db, processors: {}, now: () => new Date() },
        asked.id,
        {
          userId: confirmer,
          canConfirm: true,
          manualReference: null,
          refundMethod: 'CASH',
          exception:
            enabled === null
              ? null
              : {
                  enabled,
                  authorized: true,
                  terminalRejectionRef: 'RECHAZO-51',
                  exceptionReason: 'La clienta canceló su tarjeta',
                  signedReceiptFolio,
                },
        },
        null
      );
    expect((await confirm(null)).body).toMatchObject({
      detail: 'REFUND_METHOD_MISMATCH',
    });
    expect((await confirm(false)).body).toMatchObject({
      detail: 'TERMINAL_EXCEPTION_DISABLED',
    });
    expect((await confirm(true)).status).toBe(200);
    const kept = await db.query(
      'SELECT status, refund_method, cancelled_card_exception, terminal_rejection_ref, signed_receipt_folio FROM order_returns WHERE id = ?',
      [asked.id]
    );
    expect(kept).toEqual([
      {
        status: 'REFUNDED',
        refund_method: 'CASH',
        cancelled_card_exception: 1,
        terminal_rejection_ref: 'RECHAZO-51',
        signed_receipt_folio: signedReceiptFolio,
      },
    ]);

    // The database refuses a proof kept in part, one not paid in cash and a folio used twice.
    const check = 'ck_order_returns_cancelled_card_exception';
    for (const half of [
      'UPDATE order_returns SET exception_reason = NULL WHERE id = ?',
      "UPDATE order_returns SET signed_receipt_folio = '' WHERE id = ?",
      "UPDATE order_returns SET refund_method = 'TERMINAL' WHERE id = ?",
      'UPDATE order_returns SET refund_method = NULL WHERE id = ?',
      'UPDATE order_returns SET cancelled_card_exception = 0 WHERE id = ?',
    ]) {
      await expect(db.query(half, [asked.id])).rejects.toThrow(check);
    }
    await expect(
      db.query(
        "INSERT INTO order_returns (location_id, order_id, reason, refund_method, cancelled_card_exception, terminal_rejection_ref, exception_reason, signed_receipt_folio) SELECT (SELECT id FROM store_locations WHERE is_web_fulfillment = 1), order_id, reason, 'CASH', 1, 'RECHAZO-52', 'Otra tarjeta cancelada', signed_receipt_folio FROM order_returns WHERE id = ?",
        [asked.id]
      )
    ).rejects.toThrow('uq_order_returns_signed_folio');

    await db.query('DELETE FROM pos_cash_movements WHERE shift_id = ?', [
      shift.id,
    ]);
    await db.query('DELETE FROM order_return_items WHERE return_id = ?', [
      asked.id,
    ]);
    await db.query('DELETE FROM order_returns WHERE id = ?', [asked.id]);
    await db.query(
      'DELETE i FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.order_number = ?',
      [orderNumber]
    );
    await db.query('DELETE FROM orders WHERE order_number = ?', [orderNumber]);
    await db.query('DELETE FROM pos_shifts WHERE id = ?', [shift.id]);
  });
});

describe('the fiscal profile on real SQL (migration 021, fiscalProfiles.ts, FC 077 F1)', () => {
  it('keeps one profile per account, replacing it, with the name and the postal code sealed', async () => {
    const [{ id }] = await db.query<{ id: string }>(
      'SELECT id FROM users ORDER BY created_at LIMIT 1'
    );
    const key = Buffer.alloc(32, 1);
    const profile = {
      rfc: 'XAXX010101000',
      legalName: 'LA ROSA',
      taxSystem: '612',
      postalCode: '98612',
      defaultCfdiUse: 'G03',
    };
    await db.transaction((tx) => saveFiscalProfile(tx, key, id, profile));
    const changed = { ...profile, rfc: 'ÑAB010101AB1', defaultCfdiUse: 'CP01' };
    await db.transaction((tx) => saveFiscalProfile(tx, key, id, changed));

    expect(await readFiscalProfile(db, key, id)).toEqual(changed);
    const rows = await db.query<{ legal_name_enc: Buffer }>(
      'SELECT legal_name_enc FROM customer_fiscal_profiles WHERE user_id = ?',
      [id]
    );
    expect(rows).toHaveLength(1);
    expect(String(rows[0].legal_name_enc)).not.toContain('LA ROSA');
    await db.query('DELETE FROM customer_fiscal_profiles WHERE user_id = ?', [
      id,
    ]);
  });
});

describe('the security of the account on real SQL (accountSecurity.ts, FC 079 F0)', () => {
  it('lists and closes only the sessions and devices of one account', async () => {
    const users = await db.query<{ id: string }>(
      'SELECT id FROM users ORDER BY created_at LIMIT 2'
    );
    const [mine, theirs] = [users[0].id, users[1].id];
    const now = new Date();
    const open = (userId: string) =>
      openSession(db, {
        challengeId: null,
        userId,
        privileged: false,
        ip: '127.0.0.1',
        userAgent: 'real-sql',
        now,
      });
    const ids = async (userId: string) =>
      (await listSessions(db, userId, '', new Date())).map((s) => s.id);
    await db.query('DELETE FROM user_sessions WHERE user_id IN (?, ?)', [
      mine,
      theirs,
    ]);
    const current = tokenHash((await open(mine)).token);
    const other = tokenHash((await open(mine)).token);
    const foreign = tokenHash((await open(theirs)).token);
    await rememberDevice(db, {
      userId: mine,
      ip: null,
      userAgent: 'real-sql',
      now,
    });
    const [device] = await listDevices(db, mine, new Date());
    expect(device).toMatchObject({ userAgent: 'real-sql' });

    const close = (id: string) =>
      db.transaction((tx) =>
        closeOneSession(tx, { id, userId: mine, current, now: new Date() })
      );
    expect(await close(foreign)).toBe('SESSION_FORBIDDEN');
    expect(await close(current)).toBe('CANNOT_REVOKE_CURRENT_SESSION');
    expect(
      await db.transaction((tx) => forgetOneDevice(tx, device.id, theirs))
    ).toBe('DEVICE_FORBIDDEN');
    expect(await close(other)).toBeNull();
    expect(await ids(mine)).toEqual([current]);

    const hash = await passwordHashOf(db, mine);
    await open(mine);
    await db.transaction((tx) =>
      storePassword(tx, { userId: mine, hash, current })
    );
    expect(await ids(mine)).toEqual([current]);
    expect(await ids(theirs)).toEqual([foreign]);
    expect(await listDevices(db, mine, new Date())).toEqual([]);
    await db.query('DELETE FROM user_sessions WHERE user_id IN (?, ?)', [
      mine,
      theirs,
    ]);
  });
});

describe('the second factor on real SQL (identity.ts, FC 079 F1)', () => {
  it('turns it off with its secret and codes', async () => {
    const [{ id }] = await db.query<{ id: string }>(
      'SELECT id FROM users ORDER BY created_at LIMIT 1'
    );
    await savePendingTotp(db, id, 'v1:real-sql');
    await db.transaction((tx) => enableTotp(tx, id, ['a'.repeat(64)]));
    expect((await totpOf(db, id))?.enabled).toBe(true);
    await db.transaction((tx) => disableTotp(tx, id));
    expect(await totpOf(db, id)).toBeNull();
    expect(
      await db.query(
        'SELECT id FROM two_factor_backup_codes WHERE user_id = ?',
        [id]
      )
    ).toEqual([]);
    await db.query('DELETE FROM two_factor_auth WHERE user_id = ?', [id]);
  });
});

describe('privacy of the account on real SQL (accountPrivacy.ts, FC 080 F1)', () => {
  it('reads what keeps an account and deletes it, leaving the trace without an owner', async () => {
    const id = 'f0800000-0000-4000-8000-000000000001';
    await db.query(
      'INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)',
      [id, 'privacy-080@example.test', '$argon2id$real-sql', 'Privacy Real']
    );
    expect(await isActiveAccount(db, id)).toBe(true);
    await db.transaction(async (tx) => {
      expect((await lockAccount(tx, id))?.email).toBe(
        'privacy-080@example.test'
      );
      await savePreferences(tx, {
        userId: id,
        marketingOptIn: true,
        ip: '192.0.2.1',
      });
    });
    const consent = await readPreferences(db, id);
    expect(consent.marketingOptIn).toBe(true);
    // Stored as UTC: read back, it is the moment it was given.
    const given = new Date(consent.consentedAt as string).getTime();
    expect(Math.abs(Date.now() - given)).toBeLessThan(60_000);
    expect(await hasStaffHistory(db, id)).toBe(false);
    expect(await pendingOperations(db, id)).toEqual({
      hasActiveOrders: false,
      hasOpenReturns: false,
      hasPendingInvoices: false,
    });
    await recordAudit(db, {
      userId: id,
      action: 'PERSONAL_DATA_EXPORTED',
      entityType: 'user',
      entityId: id,
      before: null,
      after: null,
      ip: null,
    });
    expect(await exportsInTheLastHour(db, id)).toBe(1);
    const copy = await exportAccount(db, Buffer.alloc(32, 7), id, new Date());
    expect(copy.orders).toEqual([]);
    expect(copy.returns).toEqual([]);
    expect(copy.invoices).toEqual([]);

    await db.transaction((tx) => deleteAccount(tx, id));
    expect(await isActiveAccount(db, id)).toBe(false);
    expect(
      await db.query(
        'SELECT user_id FROM user_privacy_preferences WHERE user_id = ?',
        [id]
      )
    ).toEqual([]);
    const trace = await db.query<{ user_id: string | null }>(
      'SELECT user_id FROM audit_log WHERE entity_id = ?',
      [id]
    );
    expect(trace).toEqual([{ user_id: null }]);
    await db.query('DELETE FROM audit_log WHERE entity_id = ?', [id]);
  });
});

describe('the inventory ledger on real SQL (migrations 023 and 024, FC 084 F1)', () => {
  const idOf = async () =>
    (
      await db.query<{ id: number }>(
        "SELECT id FROM products WHERE sku = 'ITEST-KARDEX'"
      )
    )[0].id;
  const sumOf = async (id: number) =>
    Number(
      (
        await db.query<{ total: string }>(
          'SELECT IFNULL(SUM(quantity_delta), 0) AS total FROM inventory_movements WHERE product_id = ?',
          [id]
        )
      )[0].total
    );

  it('keeps stock and ledger together, refuses what does not add up, and pages by cursor', async () => {
    const actorId = await anyUserId();
    await addProduct('ITEST-KARDEX', 'itest-kardex', 0);
    const id = await idOf();
    const move = (
      movementType: 'STOCK_IN' | 'SHRINKAGE',
      quantityDelta: number
    ) =>
      db.transaction((tx) =>
        recordManualMovement(
          tx,
          WEB,
          {
            productId: id,
            movementType,
            quantityDelta,
            reason: 'Conteo de la suite',
          },
          { userId: actorId, ip: null }
        )
      );

    await expect(move('STOCK_IN', 10)).resolves.toMatchObject({
      stockBefore: 0,
      stockAfter: 10,
    });
    await expect(move('SHRINKAGE', -3)).resolves.toMatchObject({
      stockAfter: 7,
    });
    await expect(move('SHRINKAGE', -8)).resolves.toBe(
      'INV_STOCK_NEGATIVE_REJECT'
    );
    await db.query(
      'UPDATE location_stock SET reserved_stock = 5 WHERE product_id = ?',
      [id]
    );
    await expect(move('SHRINKAGE', -3)).resolves.toBe(
      'INV_STOCK_BELOW_RESERVED'
    );
    await expect(sumOf(id)).resolves.toBe(7);
    await expect(
      db.query(
        "INSERT INTO inventory_movements (location_id, product_id, movement_type, quantity_delta, stock_before, stock_after) VALUES ((SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 'STOCK_IN', 1, 7, 9)",
        [id]
      )
    ).rejects.toThrow('ck_inventory_movements_balance');
    await expect(
      db.query(
        "INSERT INTO inventory_movements (location_id, product_id, movement_type, quantity_delta, stock_before, stock_after) VALUES ((SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 'STOCK_IN', -1, 7, 6)",
        [id]
      )
    ).rejects.toThrow('ck_inventory_movements_delta_sign');
    await expect(
      db.transaction((tx) => hasStaffHistory(tx, actorId))
    ).resolves.toBe(true);

    const first = await listMovements(db, {
      locationIds: [WEB],
      productId: id,
      limit: 1,
      cursor: null,
    });
    expect(first.items.map((row) => row.quantityDelta)).toEqual([-3]);
    expect(first.hasMore).toBe(true);
    const next = await listMovements(db, {
      locationIds: [WEB],
      productId: id,
      limit: 1,
      cursor: JSON.parse(
        Buffer.from(first.nextCursor as string, 'base64url').toString()
      ) as { t: string; i: number },
    });
    expect(next.items.map((row) => row.quantityDelta)).toEqual([10]);
    expect(next.hasMore).toBe(false);

    const stock = await listStock(db, {
      locationIds: [WEB],
      q: 'ITEST-KARDEX',
      lowStockOnly: true,
      limit: 50,
      cursor: null,
    });
    expect(stock.items).toMatchObject([{ stock: 7, reservedStock: 5 }]);
    // FC 105 T1.1 on real SQL: `_` and `%` are letters, never wildcards (ESCAPE '\\').
    for (const q of ['ITEST_KARDEX', 'ITEST%KARDEX']) {
      const literal = await listStock(db, {
        locationIds: [WEB],
        q,
        lowStockOnly: false,
        limit: 50,
        cursor: null,
      });
      expect(literal.items).toEqual([]);
    }
    const blank = await listStock(db, {
      locationIds: [WEB],
      q: '   ',
      lowStockOnly: true,
      limit: 50,
      cursor: null,
    });
    expect(blank.items.length).toBeGreaterThanOrEqual(stock.items.length);
    // FC 105 F2: the state a row shows (2 available, under 5: «Stock bajo») and the kind of a
    // movement, in the words of the screen.
    const stateOf = async (q: string) =>
      (
        await listStock(db, {
          locationIds: [WEB],
          q,
          lang: 'es-MX',
          lowStockOnly: false,
          limit: 100,
          cursor: null,
        })
      ).items.map((row) => row.productId);
    expect(await stateOf('stock bajo')).toContain(id);
    expect(await stateOf('agotado')).not.toContain(id);
    const ledgerOf = async (q: string, lang?: 'es-MX' | 'en') =>
      (
        await listMovements(db, {
          locationIds: [WEB],
          productId: id,
          q,
          lang,
          limit: 50,
          cursor: null,
        })
      ).items.map((row) => row.quantityDelta);
    expect(await ledgerOf('merma', 'es-MX')).toEqual([-3]);
    expect(await ledgerOf('shrinkage', 'en')).toEqual([-3]);
    expect(await ledgerOf('itest-kardex')).toEqual([-3, 10]);
    expect(await ledgerOf('zzz-nada')).toEqual([]);
    // FC 139 T1.2: what no transfer moved names none, and is not found as one.
    expect(next.items[0].transferId).toBeNull();
    expect(await ledgerOf('Transfer #', 'en')).toEqual([]);
  });
});

describe('scheduled offers and coupons on real SQL (migration 025, FC 085 F2)', () => {
  /** Windows far around now, judged against UTC_TIMESTAMP() by the database (T2.11). */
  const ALWAYS = {
    startsAt: '2000-01-01T00:00:00.000Z',
    endsAt: '2100-01-01T00:00:00.000Z',
  };
  const coupon = (code: string, maxUses: number | null) => ({
    code,
    discountType: 'PERCENT' as const,
    discountValue: 10,
    minSubtotalMxnCents: 0,
    maxDiscountMxnCents: null,
    maxUses,
    maxUsesPerCustomer: null,
    ...ALWAYS,
  });
  /** A card checkout of one ITEST-PRICE with a coupon: 10 % off 1 850.00, plus shipping. */
  const withCoupon = (code: string) =>
    createCheckout(
      deps(),
      { ...body('ITEST-PRICE', 1, 166500 + 15000), couponCode: code },
      'es-MX'
    );
  const usesOf = async (code: string) => {
    const [row] = await db.query<{ used_count: number }>(
      'SELECT used_count FROM coupons WHERE code = ?',
      [code]
    );
    return Number(row.used_count);
  };
  const redemptionOf = async (orderNumber: string) => {
    const [row] = await db.query<{
      status: string;
      discount_mxn_cents: number;
    }>(
      'SELECT r.status, r.discount_mxn_cents FROM coupon_redemptions r JOIN orders o ON o.id = r.order_id WHERE o.order_number = ?',
      [orderNumber]
    );
    return row;
  };
  let actor = '';
  let productId = 0;

  beforeAll(async () => {
    await addProduct('ITEST-PRICE', 'itest-price', 10);
    actor = await anyUserId();
    const [row] = await db.query<{ id: number }>(
      "SELECT id FROM products WHERE sku = 'ITEST-PRICE'"
    );
    productId = Number(row.id);
  });

  it('prices a product at its offer everywhere and refuses an overlapping one (T1.1, T2.2)', async () => {
    const offer = await db.transaction((tx) =>
      createPromotion(
        tx,
        { productId, promoPriceMxnCents: 149000, ...ALWAYS },
        { userId: actor, ip: null }
      )
    );
    expect(offer).toMatchObject({ promoPriceMxnCents: 149000, isActive: true });
    await expect(
      db.transaction((tx) =>
        createPromotion(
          tx,
          { productId, promoPriceMxnCents: 139000, ...ALWAYS },
          { userId: actor, ip: null }
        )
      )
    ).resolves.toBe('PROMO_OVERLAP_REJECT');
    const shown = await findProduct(db, 'itest-price');
    expect(Number(shown?.effective_price_mxn_cents)).toBe(149000);
    expect(shown?.promo_ends_at).not.toBeNull();
    const quote = await quoteCart(
      db,
      [{ sku: 'ITEST-PRICE', quantity: 1 }],
      null,
      'es-MX'
    );
    expect(quote.items[0]).toMatchObject({
      unitPriceMxnCents: 149000,
      regularUnitPriceMxnCents: 185000,
    });
    // T2.4: the person who created an offer has a history of staff work.
    await expect(
      db.transaction((tx) => hasStaffHistory(tx, actor))
    ).resolves.toBe(true);
    // Retired, the product is back at its regular price.
    await db.transaction((tx) =>
      patchPromotion(
        tx,
        (offer as { id: number }).id,
        { isActive: false },
        { userId: actor, ip: null }
      )
    );
    expect(
      Number((await findProduct(db, 'itest-price'))?.effective_price_mxn_cents)
    ).toBe(185000);
    // FC 105 F2: the retired offer is found by its SKU and by the state its card shows.
    const offers = async (q: string, lang?: 'es-MX' | 'en') =>
      (
        await listPromotions(db, {
          activeOnly: false,
          q,
          lang,
          limit: 100,
          cursor: null,
        })
      ).items.map((item) => item.id);
    const id = (offer as { id: number }).id;
    expect(await offers('itest-price')).toContain(id);
    expect(await offers('retirada', 'es-MX')).toContain(id);
    expect(await offers('Retired', 'en')).toContain(id);
    expect(await offers('100%_')).not.toContain(id);
  });

  it('finds a coupon by its code, its type of discount and its state (FC 105 F2)', async () => {
    const made = await db.transaction((tx) =>
      createCoupon(tx, coupon('ITESTBUSCA', null), {
        userId: actor,
        ip: null,
      })
    );
    const id = (made as { id: number }).id;
    const coupons = async (q: string, lang?: 'es-MX' | 'en') =>
      (
        await listCoupons(db, {
          activeOnly: false,
          q,
          lang,
          limit: 100,
          cursor: null,
        })
      ).items.map((item) => item.id);
    expect(await coupons('testbus')).toContain(id);
    expect(await coupons('porcentaje', 'es-MX')).toContain(id);
    expect(await coupons('Fixed', 'en')).not.toContain(id);
    expect(await coupons('activo', 'es-MX')).toContain(id);
    expect(await coupons('retirado', 'es-MX')).not.toContain(id);
  });

  it('keeps what a coupon covers, finds it by the state its card shows and lets a retired product go (FC 113 T2.1, T2.3)', async () => {
    const who = { userId: actor, ip: null };
    const made = await db.transaction((tx) =>
      createCoupon(
        tx,
        {
          ...coupon('ITESTALCANCE', null),
          startsAt: '2099-01-01T00:00:00.000Z',
          scopeProductId: productId,
        },
        who
      )
    );
    expect(made).toMatchObject({
      scopeProductId: productId,
      scopeProductSku: 'ITEST-PRICE',
      scopeDiscipline: null,
    });
    const id = (made as { id: number }).id;
    const change = (patch: Parameters<typeof patchCoupon>[2]) =>
      db.transaction((tx) => patchCoupon(tx, id, patch, who));
    const found = async (q: string) =>
      (
        await listCoupons(db, {
          activeOnly: false,
          q,
          lang: 'es-MX',
          limit: 100,
          cursor: null,
        })
      ).items.some((item) => item.id === id);
    expect(await Promise.all(['programado', 'activo'].map(found))).toEqual([
      true,
      false,
    ]);
    await change({
      startsAt: '2000-01-01T00:00:00.000Z',
      endsAt: '2001-01-01T00:00:00.000Z',
    });
    expect(await Promise.all(['vencido', 'activo'].map(found))).toEqual([
      true,
      false,
    ]);
    const [{ slug }] = await db.query<{ slug: string }>(
      'SELECT c.slug FROM categories c JOIN products p ON p.category_id = c.id WHERE p.id = ?',
      [productId]
    );
    expect(await change({ scopeDiscipline: slug })).toBe(
      'COUPON_SCOPE_CONFLICT'
    );
    expect(
      await change({ scopeProductId: null, scopeDiscipline: slug })
    ).toMatchObject({ scopeProductId: null, scopeDiscipline: slug });
    expect(await change({ scopeDiscipline: 'no-existe' })).toBe(
      'COUPON_SCOPE_TARGET_INVALID'
    );
    await change({ scopeProductId: productId, scopeDiscipline: null });
    await db.query('UPDATE products SET is_active = 0 WHERE id = ?', [
      productId,
    ]);
    expect(await change({ isActive: false })).toMatchObject({
      isActive: false,
      scopeProductSku: 'ITEST-PRICE',
    });
    await db.query('UPDATE products SET is_active = 1 WHERE id = ?', [
      productId,
    ]);
    expect(await found('retirado')).toBe(true);
  });

  it('sells two products with a coupon for one: each line keeps its discount and each return suggests what was paid (FC 113 T2.4)', async () => {
    const who = { userId: actor, ip: null };
    await addProduct('ITEST-LAMP113', 'itest-lamp113', 5);
    await db.transaction((tx) =>
      createCoupon(
        tx,
        { ...coupon('ITESTUNSKU', null), scopeProductId: productId },
        who
      )
    );
    const [lamp] = await db.query<{ price_mxn_cents: number }>(
      "SELECT price_mxn_cents FROM products WHERE sku = 'ITEST-LAMP113'"
    );
    const lampPrice = Number(lamp.price_mxn_cents);
    const request = body('ITEST-PRICE', 1, 0);
    const quote = await quoteCart(
      db,
      [
        { sku: 'ITEST-LAMP113', quantity: 1 },
        { sku: 'ITEST-PRICE', quantity: 1 },
      ],
      null,
      'es-MX',
      'ITESTUNSKU'
    );
    expect(quote.summary.discountMxnCents).toBe(18500);
    const outcome = await createCheckout(
      deps(),
      {
        ...request,
        items: [
          { sku: 'ITEST-LAMP113', quantity: 1 },
          { sku: 'ITEST-PRICE', quantity: 1 },
        ],
        couponCode: 'ITESTUNSKU',
        expectedTotalMxnCents: quote.summary.itemsTotalMxnCents + 15000,
      },
      'es-MX'
    );
    expect(outcome).toMatchObject({ ok: true });
    const orderNumber = (outcome as { session: { orderNumber: string } })
      .session.orderNumber;
    const sold = await db.query<{
      id: number;
      order_id: number;
      sku: string;
      discount_mxn_cents: number;
    }>(
      'SELECT i.id, i.order_id, i.sku, i.discount_mxn_cents FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.order_number = ? ORDER BY i.sku',
      [orderNumber]
    );
    expect(
      sold.map((row) => [row.sku, Number(row.discount_mxn_cents)])
    ).toEqual([
      ['ITEST-LAMP113', 0],
      ['ITEST-PRICE', 18500],
    ]);
    const askReturn = async (row: (typeof sold)[number]) => {
      const made = await db.query(
        "INSERT INTO order_returns (location_id, order_id, status, reason, requested_by) VALUES ((SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 'REQUESTED', 'CHANGED_MIND', ?)",
        [row.order_id, actor]
      );
      const returnId = (made as unknown as { insertId: number }).insertId;
      await db.query(
        'INSERT INTO order_return_items (return_id, order_item_id, quantity) VALUES (?, ?, 1)',
        [returnId, row.id]
      );
      return returnId;
    };
    const ids = await Promise.all(sold.map(askReturn));
    const board = await listReturns(db, {
      locationIds: [WEB],
      status: 'REQUESTED',
      includeBlocked: false,
      channel: null,
      limit: 100,
      cursor: null,
    });
    expect(
      ids.map(
        (one) =>
          board.items.find((item) => item.id === one)?.suggestedNetMxnCents
      )
    ).toEqual([lampPrice, 166500]);
    await db.query('DELETE FROM order_return_items WHERE return_id IN (?)', [
      ids,
    ]);
    await db.query('DELETE FROM order_returns WHERE id IN (?)', [ids]);
  });

  it('reserves a use with the order, refuses the use past the limit and gives it back on expiry (T2.3)', async () => {
    await db.transaction((tx) =>
      createCoupon(tx, coupon('ITESTUNO', 1), { userId: actor, ip: null })
    );
    const first = await withCoupon(' itestuno ');
    expect(first).toMatchObject({ ok: true });
    const orderNumber = (first as { session: { orderNumber: string } }).session
      .orderNumber;
    const [order] = await db.query<{
      coupon_code: string;
      discount_mxn_cents: number;
      items_total_mxn_cents: number;
    }>(
      'SELECT coupon_code, discount_mxn_cents, items_total_mxn_cents FROM orders WHERE order_number = ?',
      [orderNumber]
    );
    expect(order).toMatchObject({ coupon_code: 'ITESTUNO' });
    expect(Number(order.discount_mxn_cents)).toBe(18500);
    expect(Number(order.items_total_mxn_cents)).toBe(166500);
    // FC 141 T2.2: the order page reads the same discount and coupon back.
    expect((await findOrder(db, orderNumber))?.order).toMatchObject({
      itemsTotalMxnCents: 166500,
      discountMxnCents: 18500,
      couponCode: 'ITESTUNO',
    });
    expect(await redemptionOf(orderNumber)).toMatchObject({
      status: 'RESERVED',
    });
    expect(await usesOf('ITESTUNO')).toBe(1);
    await expect(withCoupon('ITESTUNO')).resolves.toEqual({
      ok: false,
      status: 409,
      code: 'COUPON_USAGE_LIMIT_REACHED',
    });
    await expireOverdueOrders(
      db,
      new Date(NOW.getTime() + 30 * 24 * 60 * MINUTE)
    );
    expect(await redemptionOf(orderNumber)).toMatchObject({
      status: 'RELEASED',
    });
    expect(await usesOf('ITESTUNO')).toBe(0);
  });

  it('lets only one of two buyers racing for the last use have it (T2.3, FOR UPDATE)', async () => {
    await db.transaction((tx) =>
      createCoupon(tx, coupon('ITESTCARRERA', 1), { userId: actor, ip: null })
    );
    const outcomes = await Promise.all([
      withCoupon('ITESTCARRERA'),
      withCoupon('ITESTCARRERA'),
    ]);
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
    expect(outcomes.find((outcome) => !outcome.ok)).toMatchObject({
      status: 409,
      code: 'COUPON_USAGE_LIMIT_REACHED',
    });
    expect(await usesOf('ITESTCARRERA')).toBe(1);
  });

  it('spends a use for good once its order is paid', async () => {
    await db.transaction((tx) =>
      createCoupon(tx, coupon('ITESTPAGO', null), { userId: actor, ip: null })
    );
    const outcome = await withCoupon('ITESTPAGO');
    const orderNumber = (outcome as { session: { orderNumber: string } })
      .session.orderNumber;
    const { id } = await orderOf(orderNumber);
    await db.transaction((tx) => commitCoupon(tx, id));
    expect(await redemptionOf(orderNumber)).toMatchObject({
      status: 'COMMITTED',
    });
  });

  it('judges a window in UTC: a coupon that starts in an hour does not apply yet (T2.11)', async () => {
    const soon = new Date(Date.now() + 60 * MINUTE).toISOString();
    await db.transaction((tx) =>
      createCoupon(
        tx,
        { ...coupon('ITESTPRONTO', null), startsAt: soon },
        { userId: actor, ip: null }
      )
    );
    const quote = await quoteCart(
      db,
      [{ sku: 'ITEST-PRICE', quantity: 1 }],
      null,
      'es-MX',
      'ITESTPRONTO'
    );
    expect(quote.summary.coupon).toMatchObject({
      refusal: 'COUPON_EXPIRED_OR_NOT_STARTED',
      discountMxnCents: 0,
    });
  });
});

describe('the buyer cancels and an operator settles a review on real SQL (migration 026, FC 086 F1)', () => {
  const coupon = (code: string, maxUses: number) => ({
    code,
    discountType: 'PERCENT' as const,
    discountValue: 10,
    minSubtotalMxnCents: 0,
    maxDiscountMxnCents: null,
    maxUses,
    maxUsesPerCustomer: null,
    startsAt: '2000-01-01T00:00:00.000Z',
    endsAt: '2100-01-01T00:00:00.000Z',
  });
  const closed = processor({ cancelSession: async () => 'CANCELLED' });
  let buyer = '';
  let preparer = '';
  let confirmer = '';

  /** A card order of one ITEST-EXIT, with a coupon or not, signed in as the buyer. */
  async function placed(code?: string) {
    const total = code === undefined ? TOTAL_ONE : 166500 + 15000;
    const outcome = await createCheckout(
      deps(),
      { ...body('ITEST-EXIT', 1, total), ...(code && { couponCode: code }) },
      'es-MX',
      buyer
    );
    if (!outcome.ok) throw new Error(`checkout refused: ${outcome.code}`);
    return outcome.session.orderNumber;
  }

  /** The order expires (its reservation and coupon given back), then its payment arrives late. */
  async function paidLate(orderNumber: string) {
    const { id } = await orderOf(orderNumber);
    await db.query('UPDATE orders SET expires_at = ? WHERE id = ?', [
      new Date(Date.now() - MINUTE),
      id,
    ]);
    await expireOverdueOrders(db, new Date());
    await db.query(
      'UPDATE orders SET status_id = 6, paid_at = NOW(), payment_resource_id = ? WHERE id = ?',
      [`cs_itest_late_${id}`, id]
    );
    return id;
  }

  const countOf = async (sql: string, params: unknown[] = []) =>
    Number((await db.query<{ n: number }>(sql, params))[0].n);
  const usesOf = (code: string) =>
    countOf('SELECT used_count AS n FROM coupons WHERE code = ?', [code]);
  const ledgerOf = (orderId: number) =>
    db.query<{
      movement_type: string;
      quantity_delta: number;
      stock_before: number;
      stock_after: number;
    }>(
      'SELECT movement_type, quantity_delta, stock_before, stock_after FROM inventory_movements WHERE reference_order_id = ?',
      [orderId]
    );

  beforeAll(async () => {
    await addProduct('ITEST-EXIT', 'itest-exit', 5);
    const users = await db.query<{ id: string }>(
      'SELECT id FROM users ORDER BY created_at, id LIMIT 3'
    );
    [buyer, preparer, confirmer] = users.map((row) => row.id);
  });

  it('admits 026: LATE_PAYMENT is a reason order_returns accepts, the other words are still refused', async () => {
    const reasons = await db.query<{ check_clause: string }>(
      "SELECT CHECK_CLAUSE AS check_clause FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'ck_order_returns_reason'"
    );
    expect(reasons).toHaveLength(1);
    expect(reasons[0].check_clause).toContain("'LATE_PAYMENT'");
    const [{ id }] = await db.query<{ id: number }>(
      'SELECT id FROM orders ORDER BY id LIMIT 1'
    );
    await expect(
      db.query(
        "INSERT INTO order_returns (location_id, order_id, reason) VALUES ((SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 'LATE_PAYMEN')",
        [id]
      )
    ).rejects.toThrow(/ck_order_returns_reason/);
  });

  it('T2.1: the buyer’s pending order is cancelled once the processor closed it; the reservation and the coupon come back, no ledger', async () => {
    await db.transaction((tx) =>
      createCoupon(tx, coupon('ITESTCANCELA', 5), {
        userId: preparer,
        ip: null,
      })
    );
    const orderNumber = await placed('ITESTCANCELA');
    const before = await stockOf('ITEST-EXIT');
    expect(await usesOf('ITESTCANCELA')).toBe(1);
    const processors = { STRIPE: closed };
    await expect(
      closeBuyerPayment({ db, processors }, orderNumber, confirmer)
    ).resolves.toBe('DATA_DOMAIN_FORBIDDEN');
    await expect(
      closeBuyerPayment({ db, processors }, orderNumber, buyer)
    ).resolves.toBeNull();
    const cancelled = await db.transaction((tx) =>
      cancelBuyerOrder(tx, orderNumber, { userId: buyer, ip: null })
    );
    expect(cancelled).toEqual({
      orderNumber,
      status: 'CANCELLED',
      fulfillment: null,
    });
    const { id, status } = await orderOf(orderNumber);
    expect(status).toBe(4);
    expect(await stockOf('ITEST-EXIT')).toEqual({
      stock: before.stock,
      reserved: before.reserved - 1,
    });
    expect(await usesOf('ITESTCANCELA')).toBe(0);
    expect(await ledgerOf(id)).toEqual([]);
    expect(
      await countOf(
        "SELECT COUNT(*) AS n FROM outbox_events WHERE event_type = 'ORDER_CANCELLED' AND JSON_VALUE(payload, '$.orderId') = ?",
        [id]
      )
    ).toBe(1);
    expect(
      await countOf(
        "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'ORDER_CANCELLED_BY_BUYER' AND entity_id = ?",
        [orderNumber]
      )
    ).toBe(1);
    // L: a second cancellation finds it no longer pending and changes nothing.
    await expect(
      db.transaction((tx) =>
        cancelBuyerOrder(tx, orderNumber, { userId: buyer, ip: null })
      )
    ).resolves.toBe('ORDER_STATUS_CONFLICT');
    expect(await usesOf('ITESTCANCELA')).toBe(0);
  });

  it('T2.2: approve_paid sells the units with the ledger and commits the coupon without passing its limit', async () => {
    await db.transaction((tx) =>
      createCoupon(tx, coupon('ITESTTARDE', 1), { userId: preparer, ip: null })
    );
    const late = await placed('ITESTTARDE');
    const id = await paidLate(late);
    expect(await usesOf('ITESTTARDE')).toBe(0);
    // Another buyer takes the only use while the first order is in review.
    await placed('ITESTTARDE');
    expect(await usesOf('ITESTTARDE')).toBe(1);
    const before = await stockOf('ITEST-EXIT');
    const approved = await db.transaction((tx) =>
      resolveOrderReview(
        tx,
        late,
        {
          resolution: 'approve_paid',
          note: 'Pago tardío confirmado en Stripe',
        },
        { userId: preparer, ip: null },
        new Date()
      )
    );
    expect(approved).toEqual({
      orderNumber: late,
      status: 'PAID',
      fulfillment: null,
    });
    expect((await orderOf(late)).status).toBe(2);
    expect(await stockOf('ITEST-EXIT')).toEqual({
      stock: before.stock - 1,
      reserved: before.reserved,
    });
    expect(await ledgerOf(id)).toEqual([
      {
        movement_type: 'ONLINE_SALE',
        quantity_delta: -1,
        stock_before: before.stock,
        stock_after: before.stock - 1,
      },
    ]);
    // ck_coupons_used holds: the count stays at its limit, the use is committed anyway.
    expect(await usesOf('ITESTTARDE')).toBe(1);
    const [use] = await db.query<{ status: string }>(
      'SELECT status FROM coupon_redemptions WHERE order_id = ?',
      [id]
    );
    expect(use.status).toBe('COMMITTED');
    const [entry] = await db.query<{ after_state: string }>(
      "SELECT after_state FROM audit_log WHERE action = 'ORDER_REVIEW_APPROVED_PAID' AND entity_id = ?",
      [late]
    );
    expect(JSON.parse(entry.after_state)).toMatchObject({
      couponRecommitted: true,
      couponCountIncremented: false,
    });
    expect(
      await countOf(
        "SELECT COUNT(*) AS n FROM outbox_events WHERE event_type = 'ORDER_CONFIRMED' AND JSON_VALUE(payload, '$.orderId') = ?",
        [id]
      )
    ).toBe(1);
  });

  it('T1.2a S: without free units approve_paid is INSUFFICIENT_STOCK and changes nothing', async () => {
    const late = await placed();
    const id = await paidLate(late);
    const { stock } = await stockOf('ITEST-EXIT');
    const [{ reserved_stock: reserved }] = await db.query<{
      reserved_stock: number;
    }>(
      "SELECT ls.reserved_stock FROM location_stock ls JOIN products p ON p.id = ls.product_id WHERE p.sku = 'ITEST-EXIT'"
    );
    await db.query(
      "UPDATE location_stock ls JOIN products p ON p.id = ls.product_id SET ls.stock = ls.reserved_stock WHERE p.sku = 'ITEST-EXIT'"
    );
    await expect(
      db.transaction((tx) =>
        resolveOrderReview(
          tx,
          late,
          { resolution: 'approve_paid', note: 'Pago tardío confirmado' },
          { userId: preparer, ip: null },
          new Date()
        )
      )
    ).resolves.toBe('INSUFFICIENT_STOCK');
    expect((await orderOf(late)).status).toBe(6);
    expect(await ledgerOf(id)).toEqual([]);
    expect((await stockOf('ITEST-EXIT')).stock).toBe(Number(reserved));
    await db.query(
      "UPDATE location_stock ls JOIN products p ON p.id = ls.product_id SET ls.stock = ? WHERE p.sku = 'ITEST-EXIT'",
      [stock]
    );
  });

  it('T2.3: prepare_refund blocks the approval, and only a second operator refunds it: REFUNDED, stock untouched', async () => {
    const late = await placed();
    const id = await paidLate(late);
    const prepared = await db.transaction((tx) =>
      resolveOrderReview(
        tx,
        late,
        { resolution: 'prepare_refund', note: 'Sin piezas para surtir' },
        { userId: preparer, ip: null },
        new Date()
      )
    );
    expect(prepared).toMatchObject({
      orderNumber: late,
      status: 'NEEDS_REVIEW',
      refundMxnCents: TOTAL_ONE,
    });
    const returnId = (prepared as { returnId: number }).returnId;
    const board = await listReturns(db, {
      locationIds: [WEB],
      status: 'PREPARED',
      includeBlocked: false,
      channel: null,
      limit: 100,
      cursor: null,
    });
    expect(board.items.find((row) => row.id === returnId)).toMatchObject({
      reason: 'LATE_PAYMENT',
      items: [],
      restock: false,
      refundMxnCents: TOTAL_ONE,
      suggestedNetMxnCents: null,
    });
    // N: the prepared refund and the approval exclude each other.
    await expect(
      db.transaction((tx) =>
        resolveOrderReview(
          tx,
          late,
          { resolution: 'approve_paid', note: 'Al final sí hay piezas' },
          { userId: confirmer, ip: null },
          new Date()
        )
      )
    ).resolves.toBe('REVIEW_REFUND_ALREADY_PREPARED');
    const before = await stockOf('ITEST-EXIT');
    const confirmDeps = {
      db,
      processors: {
        STRIPE: processor({
          createRefund: async () => ({ refundId: `re_itest_late_${returnId}` }),
        }),
      },
      now: () => new Date(),
    };
    const self = await confirmReturn(
      confirmDeps,
      returnId,
      { userId: preparer, canConfirm: true, manualReference: null },
      null
    );
    expect(self.status).toBe(403);
    const done = await confirmReturn(
      confirmDeps,
      returnId,
      { userId: confirmer, canConfirm: true, manualReference: null },
      null
    );
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({
      status: 'REFUNDED',
      reason: 'LATE_PAYMENT',
    });
    expect((await orderOf(late)).status).toBe(5);
    expect(await stockOf('ITEST-EXIT')).toEqual(before);
    expect(await ledgerOf(id)).toEqual([]);
  });
});

describe('the CRM on real SQL (migration 027, crm.ts, FC 087 F1)', () => {
  const BUYER = 'f0870000-0000-4000-8000-000000000001';
  const FLEETING = 'f0870000-0000-4000-8000-000000000002';
  const CLERK = 'f0870000-0000-4000-8000-000000000003';
  let checker = '';
  let sequence = 0;

  /** One order of the buyer, straight in the table, in a status and as test or not. */
  async function orderOf(
    status: number,
    total: number,
    isTest = 0
  ): Promise<number> {
    sequence += 1;
    const paid = [2, 7].includes(status);
    const inserted = await db.query(
      "INSERT INTO orders (location_id, order_number, user_id, status_id, is_test, paid_at, payment_resource_id, payment_method_id, shipping_zone_id, items_base_mxn_cents, items_tax_mxn_cents, items_total_mxn_cents, shipping_base_mxn_cents, shipping_tax_mxn_cents, shipping_total_mxn_cents, total_mxn_cents, customer_name_enc, customer_email_enc, customer_phone_enc, shipping_address_enc, customer_email_hmac, access_token_hash, privacy_consent_at, expires_at) SELECT (SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, ?, ?, ?, ?, ?, (SELECT MIN(id) FROM payment_methods), (SELECT MIN(id) FROM shipping_zones), ?, 0, ?, 0, 0, 0, ?, UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX(SHA2(?, 256)), UNHEX(SHA2(?, 256)), UTC_TIMESTAMP(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY)",
      [
        `YEK-2026-CRM${String(sequence).padStart(5, '0')}`,
        BUYER,
        status,
        isTest,
        paid ? new Date() : null,
        paid ? `cs_itest_crm_${sequence}` : null,
        total,
        total,
        total,
        `crm-mail-${sequence}`,
        `crm-token-${sequence}`,
      ]
    );
    return (inserted as unknown as { insertId: number }).insertId;
  }

  beforeAll(async () => {
    for (const [id, mail] of [
      [BUYER, 'crm-buyer@example.test'],
      [FLEETING, 'crm-fleeting@example.test'],
      [CLERK, 'crm-clerk@example.test'],
    ]) {
      await db.query(
        'INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)',
        [id, mail, '$argon2id$real-sql', 'CRM Real']
      );
      await db.query(
        "INSERT INTO user_roles (user_id, role_id) VALUES (?, 'customer')",
        [id]
      );
    }
    // The clerk is staff: it holds customer too, as every staff account does.
    await db.query(
      "INSERT INTO user_roles (user_id, role_id) VALUES (?, 'staff_orders')",
      [CLERK]
    );
    checker = await anyUserId();
  });

  it('counts paid, non-test orders net of refunds, and keeps the staff out (T0.1, T2.1)', async () => {
    const kept = await orderOf(2, 600_000);
    await orderOf(7, 500_000);
    await orderOf(1, 900_000);
    await orderOf(2, 900_000, 1);
    await db.query(
      "INSERT INTO order_returns (location_id, order_id, status, reason, refund_mxn_cents, restock, prepared_by, confirmed_by, prepared_at, confirmed_at) VALUES ((SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 'REFUNDED', 'DEFECT', 200000, 1, ?, ?, NOW(), NOW())",
      [kept, CLERK, checker]
    );
    const page = await listCustomers(db, {
      limit: 100,
      cursor: null,
      search: 'crm-',
    });
    expect(page.items.map((item) => item.id).sort()).toEqual(
      [BUYER, FLEETING].sort()
    );
    const buyer = page.items.find((item) => item.id === BUYER);
    expect(buyer?.metrics).toMatchObject({
      orderCount: 2,
      ltvMxnCents: 900_000,
      avgTicketMxnCents: 450_000,
      segment: 'REPEAT',
    });
    expect(
      await readCustomer(db, null, CLERK, { limit: 20, cursor: null })
    ).toBeNull();
    const card = await readCustomer(db, null, BUYER, {
      limit: 20,
      cursor: null,
    });
    // The card shows the last orders as they are, the test one marked.
    expect(card?.recentOrders).toHaveLength(4);
    expect(card?.recentOrders.filter((order) => order.isTest)).toHaveLength(1);
    // The card is what the contract says, so the console can read it: an order being prepared
    // stays PAID and says its step apart (FC 068, ADR 0014).
    expect(crmCustomerDetailSchema.safeParse(card).success).toBe(true);
    expect(card?.recentOrders).toContainEqual(
      expect.objectContaining({ status: 'PAID', fulfillment: 'PREPARING' })
    );
  });

  it('tags, notes and filters a customer, and the staff keep the history (T1.1–T1.4)', async () => {
    const actor = { userId: CLERK, ip: null };
    const tag = await db.transaction((tx) =>
      createTag(tx, { slug: 'itest-crm', name: 'ITest CRM' }, actor)
    );
    const tagId = (tag as { id: number }).id;
    await expect(
      db.transaction((tx) =>
        createTag(tx, { slug: 'itest-crm', name: 'Otra' }, actor)
      )
    ).resolves.toBe('CRM_TAG_SLUG_EXISTS');
    await db.transaction((tx) => assignTag(tx, BUYER, tagId, actor));
    await expect(
      db.transaction((tx) => assignTag(tx, BUYER, tagId, actor))
    ).resolves.toBe('CRM_TAG_ALREADY_ASSIGNED');
    await expect(
      db.transaction((tx) => assignTag(tx, CLERK, tagId, actor))
    ).resolves.toBe('CUSTOMER_NOT_FOUND');
    const tagged = await listCustomers(db, {
      limit: 100,
      cursor: null,
      tagSlug: 'itest-crm',
    });
    expect(tagged.items.map((item) => item.id)).toEqual([BUYER]);
    await db.transaction((tx) =>
      addNote(tx, FLEETING, 'Pidió factura por teléfono', actor)
    );
    await db.transaction((tx) => assignTag(tx, FLEETING, tagId, actor));
    // A note too short is refused by the table itself, whatever the API checked first.
    await expect(
      db.query(
        'INSERT INTO customer_notes (user_id, author_user_id, body) VALUES (?, ?, ?)',
        [BUYER, CLERK, '  a ']
      )
    ).rejects.toThrow(/ck_customer_notes/);
    await db.transaction((tx) =>
      patchTag(tx, tagId, { isActive: false }, actor)
    );
    const active = await listTags(db, {
      activeOnly: true,
      limit: 100,
      cursor: null,
    });
    expect(active.items.some((item) => item.id === tagId)).toBe(false);
    // A retired tag is given to no one else, and those who carry it keep it.
    await expect(
      db.transaction((tx) => assignTag(tx, BUYER, tagId, actor))
    ).resolves.toBe('CRM_TAG_NOT_FOUND');
    await expect(
      db.transaction((tx) => unassignTag(tx, BUYER, tagId, actor))
    ).resolves.toEqual({ customerId: BUYER, tags: [] });
    await expect(
      db.transaction((tx) => unassignTag(tx, BUYER, tagId, actor))
    ).resolves.toBe('CUSTOMER_TAG_LINK_NOT_FOUND');
    await expect(hasStaffHistory(db, CLERK)).resolves.toBe(true);
    const audited = await db.query<{ action: string }>(
      "SELECT action FROM audit_log WHERE entity_type = 'crm' AND user_id = ? ORDER BY id",
      [CLERK]
    );
    expect(audited.map((row) => row.action)).toEqual([
      'CRM_TAG_CREATED',
      'CRM_TAG_ASSIGNED',
      'CRM_NOTE_CREATED',
      'CRM_TAG_ASSIGNED',
      'CRM_TAG_UPDATED',
      'CRM_TAG_UNASSIGNED',
    ]);
  });

  it('FC 105 F2 · finds a customer by any word its row shows: name, e-mail, tag, consent and segment, and a tag by its words', async () => {
    const ours = async (q: string, lang?: 'es-MX' | 'en') =>
      (await listCustomers(db, { limit: 100, cursor: null, q, lang })).items
        .map((item) => item.id)
        .filter((id) => id === BUYER || id === FLEETING)
        .sort();
    expect(await ours('crm-fleeting@')).toEqual([FLEETING]);
    expect(await ours('crm real')).toEqual([BUYER, FLEETING].sort());
    // Only the fleeting customer still carries the retired tag.
    expect(await ours('itest crm')).toEqual([FLEETING]);
    // The buyer has two paid orders (Recurrente); the fleeting one, none (Prospecto).
    expect(await ours('recurrente', 'es-MX')).toEqual([BUYER]);
    expect(await ours('Prospect', 'en')).toEqual([FLEETING]);
    expect(await ours('vip', 'es-MX')).toEqual([]);
    expect(await ours('no aceptado', 'es-MX')).toEqual(
      [BUYER, FLEETING].sort()
    );
    expect(await ours('zzz-nadie')).toEqual([]);
    const tags = async (q: string, lang?: 'es-MX' | 'en') =>
      (
        await listTags(db, {
          activeOnly: false,
          q,
          lang,
          limit: 100,
          cursor: null,
        })
      ).items.map((item) => item.slug);
    expect(await tags('ITEST-CRM')).toContain('itest-crm');
    expect(await tags('inactiva', 'es-MX')).toContain('itest-crm');
    expect(await tags('activa', 'es-MX')).toContain('itest-crm');
    expect(await tags('Active', 'en')).toContain('itest-crm');
  });

  it('FC 105 F3b · finds a customer by the figures its row shows and bounds the directory by range, each order read by its index (T1.5)', async () => {
    const ours = async (
      query: Parameters<typeof listCustomers>[1] extends infer Q
        ? Omit<Q, 'limit' | 'cursor'>
        : never
    ) =>
      (await listCustomers(db, { limit: 100, cursor: null, ...query })).items
        .map((item) => item.id)
        .filter((id) => id === BUYER || id === FLEETING)
        .sort();
    // The buyer: two paid orders, $11,000.00 less a refund of $2,000.00 ($9,000.00); the
    // fleeting one: none.
    expect(await ours({ q: '2' })).toEqual([BUYER]);
    expect(await ours({ q: '0' })).toEqual([FLEETING]);
    expect(await ours({ q: '9000' })).toEqual([BUYER]);
    expect(await ours({ q: '$9,000.00 MXN' })).toEqual([BUYER]);
    expect(await ours({ q: '9,000.01' })).toEqual([]);
    expect(await ours({ minOrders: 1 })).toEqual([BUYER]);
    expect(await ours({ maxOrders: 0 })).toEqual([FLEETING]);
    expect(
      await ours({ minLtvMxnCents: 900_000, maxLtvMxnCents: 900_000 })
    ).toEqual([BUYER]);
    expect(await ours({ maxLtvMxnCents: 899_999 })).toEqual([FLEETING]);
    expect(await ours({ minOrders: 1, maxLtvMxnCents: 100 })).toEqual([]);
    expect(await ours({ minOrders: 2, q: 'crm real' })).toEqual([BUYER]);
    // The plan (EXPLAIN): every read of orders and refunds has its index.
    const seen: { sql: string; params: unknown[] }[] = [];
    const spy = {
      ...db,
      query: async <T>(sql: string, params?: unknown[]) => {
        seen.push({ sql, params: params ?? [] });
        return db.query<T>(sql, params);
      },
    } as typeof db;
    await listCustomers(spy, {
      limit: 50,
      cursor: null,
      q: '9000',
      minOrders: 1,
      maxLtvMxnCents: 1_000_000,
    });
    const directory = seen.find(({ sql }) =>
      sql.startsWith('SELECT u.id, u.email')
    ) as { sql: string; params: unknown[] };
    const plan = await db.query<{
      table: string;
      possible_keys: string | null;
    }>(`EXPLAIN ${directory.sql}`, directory.params);
    const keysOf = (table: string) =>
      plan
        .filter((row) => row.table === table)
        .map((row) => row.possible_keys ?? '');
    // With a handful of rows the optimizer may read a whole table; what the plan must show is that
    // every read of a customer's orders can go by its index, and every refund by its order's.
    expect(keysOf('o').length).toBeGreaterThan(0);
    for (const keys of keysOf('o')) {
      expect(keys).toContain('ix_orders_user_created_id');
    }
    expect(keysOf('r').length).toBeGreaterThan(0);
    for (const keys of keysOf('r')) {
      expect(keys).toContain('ix_order_returns_order');
    }
  });

  it('gives the notes in the copy and erases them with the account, the tag stays (ARCO)', async () => {
    const copy = await exportAccount(
      db,
      Buffer.alloc(32, 7),
      FLEETING,
      new Date()
    );
    expect(copy.crmNotes).toEqual([
      { body: 'Pidió factura por teléfono', createdAt: expect.any(String) },
    ]);
    await db.transaction((tx) => deleteAccount(tx, FLEETING));
    const count = async (sql: string) =>
      Number((await db.query<{ n: number }>(sql, [FLEETING]))[0].n);
    expect(
      await count('SELECT COUNT(*) AS n FROM customer_notes WHERE user_id = ?')
    ).toBe(0);
    expect(
      await count(
        'SELECT COUNT(*) AS n FROM customer_tag_links WHERE user_id = ?'
      )
    ).toBe(0);
    const [tag] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM crm_tags WHERE slug = 'itest-crm'"
    );
    expect(Number(tag.n)).toBe(1);
  });
});

describe('the campaigns on real SQL (migration 028, campaigns.ts, FC 088 F1)', () => {
  const KEY = Buffer.alloc(32, 5);
  /** Opted-in customers of the first tag, and of the second one. */
  const A1 = 'f0880000-0000-4000-8000-0000000000a1';
  const A2 = 'f0880000-0000-4000-8000-0000000000a2';
  const B1 = 'f0880000-0000-4000-8000-0000000000b1';
  const B2 = 'f0880000-0000-4000-8000-0000000000b2';
  /** Of the first tag too, but never reachable: no consent, staff, inactive. */
  const SILENT = 'f0880000-0000-4000-8000-0000000000c1';
  const CLERK = 'f0880000-0000-4000-8000-0000000000c2';
  const ASLEEP = 'f0880000-0000-4000-8000-0000000000c3';
  const FILLER = 'ITEST_088_QUOTA_FILLER';
  const draft = {
    name: 'ITest campaña',
    subjectEs: 'Nuevas mochilas',
    bodyEs: 'Ya llegaron.\n\nVen a verlas.',
    subjectEn: 'New backpacks',
    bodyEn: 'They are here.',
  };
  let actor = { userId: '', ip: null as string | null };
  let tagA = 0;
  let tagB = 0;

  const launch = (id: number) =>
    db.transaction((tx) =>
      launchCampaign(tx, id, actor, { mailReady: true, now: new Date() })
    );
  const draftFor = async (targetTagId: number) => {
    const made = await db.transaction((tx) =>
      createDraft(tx, { ...draft, targetTagId }, actor)
    );
    return (made as { id: number }).id;
  };
  const campaignRow = async (id: number) =>
    (
      await db.query<{
        status: string;
        recipient_count: number;
        sent_count: number;
        skipped_opt_out_count: number;
        failed_count: number;
      }>(
        'SELECT status, recipient_count, sent_count, skipped_opt_out_count, failed_count FROM email_campaigns WHERE id = ?',
        [id]
      )
    )[0];
  const deliveries = (id: number) =>
    db.query<{
      user_id: string | null;
      status: string;
      outbox_event_id: number | null;
      sent_at: Date | null;
    }>(
      'SELECT user_id, status, outbox_event_id, sent_at FROM email_campaign_deliveries WHERE campaign_id = ? ORDER BY user_id',
      [id]
    );

  beforeAll(async () => {
    const people: [string, string, number][] = [
      [A1, 'a1', 1],
      [A2, 'a2', 1],
      [B1, 'b1', 1],
      [B2, 'b2', 1],
      [SILENT, 'silent', 0],
      [CLERK, 'clerk', 1],
      [ASLEEP, 'asleep', 1],
    ];
    await db.query(
      'INSERT INTO users (id, email, password_hash, full_name, preferred_locale) VALUES ?',
      [
        people.map(([id, mail]) => [
          id,
          `campaign-${mail}@example.test`,
          '$argon2id$real-sql',
          'Campaign Real',
          mail === 'a2' ? 'en' : 'es-MX',
        ]),
      ]
    );
    await db.query('INSERT INTO user_roles (user_id, role_id) VALUES ?', [
      [...people.map(([id]) => [id, 'customer']), [CLERK, 'staff_orders']],
    ]);
    await db.query(
      'INSERT INTO user_privacy_preferences (user_id, marketing_opt_in) VALUES ?',
      [people.map(([id, , optIn]) => [id, optIn])]
    );
    await db.query('UPDATE users SET is_active = 0 WHERE id = ?', [ASLEEP]);
    actor = { userId: await anyUserId(), ip: '127.0.0.1' };
    const tag = async (slug: string) =>
      (
        (await db.transaction((tx) =>
          createTag(tx, { slug, name: slug }, actor)
        )) as { id: number }
      ).id;
    tagA = await tag('itest-088-a');
    tagB = await tag('itest-088-b');
    await db.query(
      'INSERT INTO customer_tag_links (user_id, tag_id, assigned_by) VALUES ?',
      [
        [
          ...[A1, A2, SILENT, CLERK, ASLEEP].map((id) => [
            id,
            tagA,
            actor.userId,
          ]),
          ...[B1, B2].map((id) => [id, tagB, actor.userId]),
        ],
      ]
    );
  });

  afterAll(async () => {
    await db.query('DELETE FROM outbox_events WHERE event_type = ?', [FILLER]);
  });

  it('reaches only active customers of the CRM with consent, by tag and by segment (T2.1)', async () => {
    expect(await previewAudience(db, { targetTagId: tagA })).toEqual({
      eligibleCount: 2,
    });
    expect(
      await previewAudience(db, {
        targetTagId: tagA,
        targetSegment: 'PROSPECT',
      })
    ).toEqual({ eligibleCount: 2 });
    expect(
      await previewAudience(db, { targetTagId: tagA, targetSegment: 'VIP' })
    ).toEqual({ eligibleCount: 0 });
    const retired = await db.transaction((tx) =>
      createDraft(tx, { ...draft, targetTagId: 999_999 }, actor)
    );
    expect(retired).toBe('CRM_TAG_NOT_FOUND');
  });

  it('serializes two launches on the daily quota: exactly one launches, the other is refused (T2.1, 815_AN)', async () => {
    const [{ used }] = await db.query<{ used: number }>(
      "SELECT (SELECT COUNT(*) FROM outbox_events WHERE status = 'SENT' AND sent_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY)) + (SELECT COUNT(*) FROM email_campaign_deliveries WHERE status = 'QUEUED') AS used"
    );
    // Leave room for 3: each campaign (2 recipients) fits alone, not both together.
    const filler = 1000 - 300 - Number(used) - 3;
    await db.query(
      'INSERT INTO outbox_events (event_type, payload, status, sent_at) VALUES ?',
      [Array.from({ length: filler }, () => [FILLER, '{}', 'SENT', new Date()])]
    );
    const first = await draftFor(tagA);
    const second = await draftFor(tagB);
    const outcomes = await Promise.all([launch(first), launch(second)]);
    const launched = outcomes.filter((outcome) => typeof outcome !== 'string');
    expect(launched).toHaveLength(1);
    expect(
      outcomes.filter((outcome) => outcome === 'CAMPAIGN_DAILY_QUOTA')
    ).toHaveLength(1);
    // Whichever won, the first campaign is the one the rest of the suite sends.
    if ((launched[0] as { id: number }).id !== first) {
      await db.transaction((tx) => cancelCampaign(tx, second, actor));
      expect(await launch(first)).toMatchObject({ id: first });
    }
    expect(await campaignRow(first)).toMatchObject({
      status: 'QUEUED',
      recipient_count: 2,
    });
    const queued = await deliveries(first);
    expect(queued.map((row) => [row.user_id, row.status])).toEqual([
      [A1, 'QUEUED'],
      [A2, 'QUEUED'],
    ]);
    const events = await db.query<{ id: number; payload: string }>(
      "SELECT id, payload FROM outbox_events WHERE event_type = 'CAMPAIGN_EMAIL' AND id IN (?)",
      [queued.map((row) => row.outbox_event_id)]
    );
    expect(events.map((row) => JSON.parse(row.payload).campaignId)).toEqual([
      first,
      first,
    ]);
    await expect(
      db.query(
        'INSERT INTO email_campaign_deliveries (campaign_id, user_id) VALUES (?, ?)',
        [first, A1]
      )
    ).rejects.toThrow('uq_campaign_delivery_user');
    const page = await listCampaigns(db, { limit: 100, cursor: null });
    expect(page.items.map((item) => item.id)).toContain(first);
    // FC 105 F2: found by a subject, a body in either language and its status in words.
    const found = async (q: string, lang?: 'es-MX' | 'en') =>
      (
        await listCampaigns(db, { q, lang, limit: 100, cursor: null })
      ).items.map((item) => item.id);
    expect(await found('nuevas mochilas')).toContain(first);
    expect(await found('they are here')).toContain(first);
    expect(await found('en envío', 'es-MX')).toContain(first);
    expect(await found('Draft', 'en')).not.toContain(first);
    expect(await found('zzz-nada')).toEqual([]);
  });

  it('sends what still has consent, skips who left in the queue and completes the campaign (T2.2)', async () => {
    const [campaign] = await db.query<{ id: number }>(
      "SELECT id FROM email_campaigns WHERE status = 'QUEUED' AND target_tag_id = ?",
      [tagA]
    );
    await db.query(
      'UPDATE user_privacy_preferences SET marketing_opt_in = 0 WHERE user_id = ?',
      [A2]
    );
    const sent: { to: string; headers?: Record<string, string> }[] = [];
    const outbox = createOutboxDispatcher({
      db,
      totpKey: KEY,
      authSecret: KEY,
      apiUrl: 'https://apiv1.yekora.mx',
      piiKey: null,
      siteUrl: 'https://yekora.mx',
      send: async (message) => {
        sent.push(message);
      },
      now: () => new Date(),
      log: { error: () => undefined, warn: () => undefined },
      wait: async () => undefined,
    });
    outbox.kick();
    await outbox.drain();
    const ours = sent.filter((message) => message.to.startsWith('campaign-'));
    expect(ours.map((message) => message.to)).toEqual([
      'campaign-a1@example.test',
    ]);
    const token = /token=([^>]+)>/.exec(
      ours[0].headers?.['List-Unsubscribe'] as string
    )?.[1] as string;
    expect(readUnsubscribeToken(KEY, token, new Date())).toEqual({
      userId: A1,
    });
    expect(await campaignRow(campaign.id)).toMatchObject({
      status: 'COMPLETED',
      sent_count: 1,
      skipped_opt_out_count: 1,
      failed_count: 0,
    });
    const closed = await deliveries(campaign.id);
    expect(closed.map((row) => row.status)).toEqual([
      'SENT',
      'SKIPPED_OPT_OUT',
    ]);
    const events = await db.query<{ status: string; sent_at: Date | null }>(
      'SELECT status, sent_at FROM outbox_events WHERE id IN (?) ORDER BY id',
      [closed.map((row) => row.outbox_event_id)]
    );
    expect(events.map((row) => [row.status, row.sent_at !== null])).toEqual([
      ['SENT', true],
      ['SENT', false],
    ]);
    expect(
      await db.transaction((tx) => cancelCampaign(tx, campaign.id, actor))
    ).toBe('CAMPAIGN_STATUS_CONFLICT');
    expect(await launch(campaign.id)).toBe('CAMPAIGN_STATUS_CONFLICT');
  });

  it('cancels a campaign being sent: what is queued never leaves (T1.4)', async () => {
    const id = await draftFor(tagA);
    expect(await launch(id)).toMatchObject({ recipientCount: 1 });
    expect(
      await db.transaction((tx) => cancelCampaign(tx, id, actor))
    ).toMatchObject({ status: 'CANCELLED' });
    expect((await deliveries(id)).map((row) => row.status)).toEqual([
      'CANCELLED',
    ]);
    const sent: string[] = [];
    const outbox = createOutboxDispatcher({
      db,
      totpKey: KEY,
      authSecret: KEY,
      apiUrl: 'https://apiv1.yekora.mx',
      piiKey: null,
      siteUrl: 'https://yekora.mx',
      send: async (message) => {
        sent.push(message.to);
      },
      now: () => new Date(),
      log: { error: () => undefined, warn: () => undefined },
      wait: async () => undefined,
    });
    outbox.kick();
    await outbox.drain();
    expect(sent.filter((to) => to.startsWith('campaign-'))).toEqual([]);
    expect(await campaignRow(id)).toMatchObject({
      status: 'CANCELLED',
      sent_count: 0,
      skipped_opt_out_count: 0,
    });
    const audited = await db.query<{ action: string }>(
      "SELECT action FROM audit_log WHERE entity_type = 'campaign' AND entity_id = ? ORDER BY id",
      [`campaign:${id}`]
    );
    expect(audited.map((row) => row.action)).toEqual([
      'CAMPAIGN_DRAFT_CREATED',
      'CAMPAIGN_LAUNCHED',
      'CAMPAIGN_CANCELLED',
    ]);
  });

  it('unsubscribes in one click, twice without harm, and audits no personal data (T1.3)', async () => {
    const optIn = async () =>
      Number(
        (
          await db.query<{ marketing_opt_in: number }>(
            'SELECT marketing_opt_in FROM user_privacy_preferences WHERE user_id = ?',
            [B1]
          )
        )[0].marketing_opt_in
      );
    expect(await optIn()).toBe(1);
    await db.transaction((tx) => unsubscribe(tx, B1, '127.0.0.1'));
    await db.transaction((tx) => unsubscribe(tx, B1, '127.0.0.1'));
    expect(await optIn()).toBe(0);
    await db.transaction((tx) =>
      unsubscribe(tx, 'f0880000-0000-4000-8000-0000000000ff', null)
    );
    const trail = await db.query<{
      user_id: string | null;
      after_state: string;
    }>(
      "SELECT user_id, after_state FROM audit_log WHERE action = 'MARKETING_UNSUBSCRIBED_ONE_CLICK' AND entity_id = ?",
      [B1]
    );
    expect(trail).toHaveLength(2);
    expect(trail[0].user_id).toBeNull();
    expect(trail[0].after_state).not.toContain('@');
  });

  it('keeps the campaign authors and unlinks a deleted recipient (ARCO)', async () => {
    await expect(hasStaffHistory(db, actor.userId)).resolves.toBe(true);
    await db.transaction((tx) => deleteAccount(tx, A1));
    const [unlinked] = await db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM email_campaign_deliveries WHERE user_id IS NULL AND status = ?',
      ['SENT']
    );
    expect(Number(unlinked.n)).toBeGreaterThanOrEqual(1);
  });
});

describe('the wishlist and the stock alerts on real SQL (migration 029, engagement.ts, FC 093)', () => {
  const ANA = 'f0930000-0000-4000-8000-0000000000a1';
  const BETO = 'f0930000-0000-4000-8000-0000000000a2';
  const GONE = 'f0930000-0000-4000-8000-0000000000a3';
  let tentId = 0;
  let lampId = 0;

  const alertsOf = async (userId: string) =>
    db.query<{ notified_at: Date | null }>(
      'SELECT notified_at FROM stock_alerts WHERE user_id = ? AND product_id = ?',
      [userId, tentId]
    );
  const mailsOf = async (userId: string) =>
    Number(
      (
        await db.query<{ n: number }>(
          "SELECT COUNT(*) AS n FROM outbox_events WHERE event_type = 'STOCK_BACK_IN_STOCK' AND JSON_EXTRACT(payload, '$.userId') = ?",
          [userId]
        )
      )[0].n
    );

  it('keeps one row per pair, counts the caps and lists only active products', async () => {
    for (const [id, email] of [
      [ANA, 'ana93@example.test'],
      [BETO, 'beto93@example.test'],
      [GONE, 'gone93@example.test'],
    ]) {
      await db.query(
        "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, '$argon2id$x', 'Prueba')",
        [id, email]
      );
    }
    await addProduct('ITEST-093-TENT', 'itest-093-tent', 0);
    await addProduct('ITEST-093-LAMP', 'itest-093-lamp', 4);
    const ids = await db.query<{ id: number; slug: string }>(
      "SELECT id, slug FROM products WHERE slug IN ('itest-093-tent', 'itest-093-lamp')"
    );
    tentId = ids.find((row) => row.slug === 'itest-093-tent')?.id as number;
    lampId = ids.find((row) => row.slug === 'itest-093-lamp')?.id as number;

    const add = (user: string, slug: string, kind: 'w' | 'a') =>
      db.transaction((tx) =>
        kind === 'w'
          ? addWishlistItem(tx, user, slug)
          : addStockAlert(tx, user, slug)
      );
    await expect(add(ANA, 'itest-093-tent', 'w')).resolves.toBe(
      'ENGAGEMENT_WRITE_ALLOWED'
    );
    await expect(add(ANA, 'itest-093-tent', 'w')).resolves.toBe(
      'ENGAGEMENT_WRITE_ALLOWED'
    );
    await expect(add(ANA, 'itest-093-lamp', 'w')).resolves.toBe(
      'ENGAGEMENT_WRITE_ALLOWED'
    );
    await expect(add(ANA, 'nope-093', 'w')).resolves.toBe('PRODUCT_NOT_FOUND');
    expect((await listWishlist(db, ANA)).map((item) => item.slug)).toEqual([
      'itest-093-lamp',
      'itest-093-tent',
    ]);
    // An alert only on a product with no units.
    await expect(add(ANA, 'itest-093-lamp', 'a')).resolves.toBe(
      'ENGAGEMENT_PRODUCT_INELIGIBLE'
    );
    await expect(add(ANA, 'itest-093-tent', 'a')).resolves.toBe(
      'ENGAGEMENT_WRITE_ALLOWED'
    );
    await expect(add(ANA, 'itest-093-tent', 'a')).resolves.toBe(
      'ENGAGEMENT_WRITE_ALLOWED'
    );
    expect(await listStockAlerts(db, ANA)).toHaveLength(1);
    // A retired product leaves the lists but its row stays.
    await db.query('UPDATE products SET is_active = 0 WHERE id = ?', [lampId]);
    expect(await listWishlist(db, ANA)).toHaveLength(1);
    await db.query('UPDATE products SET is_active = 1 WHERE id = ?', [lampId]);
    await db.transaction((tx) => removeWishlistItem(tx, ANA, 'itest-093-lamp'));
    await db.transaction((tx) => removeWishlistItem(tx, ANA, 'itest-093-lamp'));
    expect(await listWishlist(db, ANA)).toHaveLength(1);
  });

  it('answers a restock once, only to active accounts, and lets a new alert wait again', async () => {
    const actorId = await anyUserId();
    await db.transaction((tx) => addStockAlert(tx, BETO, 'itest-093-tent'));
    await db.transaction((tx) => addStockAlert(tx, GONE, 'itest-093-tent'));
    await db.query('UPDATE users SET is_active = 0 WHERE id = ?', [GONE]);
    const stockIn = (quantityDelta: number) =>
      db.transaction((tx) =>
        recordManualMovement(
          tx,
          WEB,
          {
            productId: tentId,
            movementType: quantityDelta > 0 ? 'STOCK_IN' : 'SHRINKAGE',
            quantityDelta,
            reason: 'Conteo de la suite 093',
          },
          { userId: actorId, ip: null }
        )
      );
    await stockIn(5);
    expect(await mailsOf(ANA)).toBe(1);
    expect(await mailsOf(BETO)).toBe(1);
    expect(await mailsOf(GONE)).toBe(0);
    expect((await alertsOf(ANA))[0].notified_at).not.toBeNull();
    // A second entry with units already on the shelf answers nobody again.
    await stockIn(3);
    expect(await mailsOf(ANA)).toBe(1);
    // Out of stock again and a new alert: it waits again and is answered once more.
    await stockIn(-8);
    await db.transaction((tx) => addStockAlert(tx, ANA, 'itest-093-tent'));
    expect((await alertsOf(ANA))[0].notified_at).toBeNull();
    await stockIn(2);
    expect(await mailsOf(ANA)).toBe(2);
  });

  it('removes one alert or all of them, and the copy and the cancellation carry them', async () => {
    // The tent ran out again, so an alert can be asked once more.
    await db.query('UPDATE location_stock SET stock = 0 WHERE product_id = ?', [
      tentId,
    ]);
    await db.transaction((tx) => addStockAlert(tx, BETO, 'itest-093-tent'));
    const copy = await exportAccount(db, Buffer.alloc(32, 7), BETO, new Date());
    expect(copy.stockAlerts.map((item) => item.slug)).toEqual([
      'itest-093-tent',
    ]);
    await db.transaction((tx) => removeStockAlert(tx, BETO, 'itest-093-tent'));
    expect(await listStockAlerts(db, BETO)).toEqual([]);
    await db.transaction((tx) => addStockAlert(tx, BETO, 'itest-093-tent'));
    await db.transaction((tx) => removeAllStockAlerts(tx, BETO));
    expect(await alertsOf(BETO)).toEqual([]);
    await db.transaction((tx) => deleteAccount(tx, ANA));
    const [left] = await db.query<{ n: number }>(
      'SELECT (SELECT COUNT(*) FROM wishlist_items WHERE user_id = ?) + (SELECT COUNT(*) FROM stock_alerts WHERE user_id = ?) AS n',
      [ANA, ANA]
    );
    expect(Number(left.n)).toBe(0);
  });
});

describe('the verified-purchase reviews on real SQL (migration 030, FC 094 F0)', () => {
  const ANA = 'f0940000-0000-4000-8000-0000000000a1';
  let productId = 0;
  let lineId = 0;

  /** One review straight in the table; each argument is what a case changes. */
  const review = (
    over: { rating?: number; status?: string; code?: string | null } = {}
  ) =>
    db.query(
      "INSERT INTO product_reviews (product_id, order_item_id, user_id, rating, title, body, display_name, locale, status, rejection_code) VALUES (?, ?, ?, ?, 'Muy buena', 'Cumple lo que promete', 'Ana P.', 'es-MX', ?, ?)",
      [
        productId,
        lineId,
        ANA,
        over.rating ?? 5,
        over.status ?? 'PENDING',
        over.code ?? null,
      ]
    );

  it('keeps one review per order line, inside the stars, the states and the closed rejection codes', async () => {
    await db.query(
      "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, 'ana94@example.test', '$argon2id$x', 'Ana Prueba')",
      [ANA]
    );
    await addProduct('ITEST-094-TENT', 'itest-094-tent', 3);
    [{ id: productId }] = await db.query<{ id: number }>(
      "SELECT id FROM products WHERE slug = 'itest-094-tent'"
    );
    const order = await db.query(
      "INSERT INTO orders (location_id, order_number, user_id, status_id, is_test, payment_method_id, shipping_zone_id, items_base_mxn_cents, items_tax_mxn_cents, items_total_mxn_cents, shipping_base_mxn_cents, shipping_tax_mxn_cents, shipping_total_mxn_cents, total_mxn_cents, customer_name_enc, customer_email_enc, customer_phone_enc, shipping_address_enc, customer_email_hmac, access_token_hash, privacy_consent_at, expires_at) SELECT (SELECT id FROM store_locations WHERE is_web_fulfillment = 1), 'YEK-2026-REV00001', ?, 1, 0, (SELECT MIN(id) FROM payment_methods), (SELECT MIN(id) FROM shipping_zones), 1000, 0, 1000, 0, 0, 0, 1000, UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX(SHA2('rev-mail', 256)), UNHEX(SHA2('rev-token', 256)), UTC_TIMESTAMP(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY)",
      [ANA]
    );
    const orderId = (order as unknown as { insertId: number }).insertId;
    const line = await db.query(
      "INSERT INTO order_items (order_id, product_id, sku, quantity, unit_price_mxn_cents, line_base_mxn_cents, line_tax_mxn_cents, line_total_mxn_cents) VALUES (?, ?, 'ITEST-094-TENT', 1, 1000, 1000, 0, 1000)",
      [orderId, productId]
    );
    lineId = (line as unknown as { insertId: number }).insertId;

    await expect(review({ rating: 0 })).rejects.toThrow();
    await expect(review({ rating: 6 })).rejects.toThrow();
    await expect(review({ status: 'DELETED' })).rejects.toThrow();
    // A code only goes with a rejection, and only from the closed catalog.
    await expect(review({ code: 'SPAM' })).rejects.toThrow();
    await expect(
      review({ status: 'REJECTED', code: 'TOO_LOW' })
    ).rejects.toThrow();
    await review({ rating: 1 });
    await expect(review()).rejects.toThrow();
    const [row] = await db.query<{ status: string; rating: number }>(
      'SELECT status, rating FROM product_reviews WHERE order_item_id = ?',
      [lineId]
    );
    expect(row).toEqual({ status: 'PENDING', rating: 1 });
  });

  it('keeps the review as an anonymous one when the account goes, and when its line is erased (031)', async () => {
    const [{ id }] = await db.query<{ id: number }>(
      'SELECT id FROM product_reviews WHERE order_item_id = ?',
      [lineId]
    );
    await db.query('DELETE FROM users WHERE id = ?', [ANA]);
    const [still] = await db.query<{ n: number; nobody: number }>(
      'SELECT COUNT(*) AS n, SUM(user_id IS NULL) AS nobody FROM product_reviews WHERE order_item_id = ?',
      [lineId]
    );
    expect([Number(still.n), Number(still.nobody)]).toEqual([1, 1]);
    // Since 031 the line may go, with the order, at the end of its legal term: the review stays.
    await db.query('DELETE FROM order_items WHERE id = ?', [lineId]);
    const [kept] = await db.query<{ order_item_id: number | null }>(
      'SELECT order_item_id FROM product_reviews WHERE id = ?',
      [id]
    );
    expect(kept.order_item_id).toBeNull();
  });
});

describe('the reviews services on real SQL (FC 094 F1)', () => {
  const BEA = 'f0940000-0000-4000-8000-0000000000b1';
  const MOD = 'f0940000-0000-4000-8000-0000000000b2';
  const NOW = new Date('2026-12-07T10:00:00Z');
  const GOOD = { rating: 4, title: 'Muy buena', body: 'Cumple lo que promete' };
  const actor = { userId: MOD, ip: null };
  let lineId = 0;

  it('lets a delivered line be reviewed once per product, and holds it until a moderator publishes it', async () => {
    for (const [id, mail, name] of [
      [BEA, 'bea94@example.test', 'Beatriz Núñez Soto'],
      [MOD, 'mod94@example.test', 'Moderadora Prueba'],
    ])
      await db.query(
        "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, '$argon2id$x', ?)",
        [id, mail, name]
      );
    await addProduct('ITEST-094B-TENT', 'itest-094b-tent', 3);
    const [{ id: productId }] = await db.query<{ id: number }>(
      "SELECT id FROM products WHERE slug = 'itest-094b-tent'"
    );
    const order = await db.query(
      "INSERT INTO orders (location_id, order_number, user_id, status_id, is_test, payment_method_id, shipping_zone_id, items_base_mxn_cents, items_tax_mxn_cents, items_total_mxn_cents, shipping_base_mxn_cents, shipping_tax_mxn_cents, shipping_total_mxn_cents, total_mxn_cents, customer_name_enc, customer_email_enc, customer_phone_enc, shipping_address_enc, customer_email_hmac, access_token_hash, privacy_consent_at, expires_at, paid_at, payment_resource_id, carrier, tracking_number, shipped_at, delivered_at) SELECT (SELECT id FROM store_locations WHERE is_web_fulfillment = 1), 'YEK-2026-REV00002', ?, (SELECT id FROM order_statuses WHERE code = 'DELIVERED'), 0, (SELECT MIN(id) FROM payment_methods), (SELECT MIN(id) FROM shipping_zones), 1000, 0, 1000, 0, 0, 0, 1000, UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX(SHA2('rev2-mail', 256)), UNHEX(SHA2('rev2-token', 256)), UTC_TIMESTAMP(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY), UTC_TIMESTAMP(), 'rev94-pay', 'dhl', 'TRK94', UTC_TIMESTAMP(), UTC_TIMESTAMP()",
      [BEA]
    );
    const line = await db.query(
      "INSERT INTO order_items (order_id, product_id, sku, quantity, unit_price_mxn_cents, line_base_mxn_cents, line_tax_mxn_cents, line_total_mxn_cents) VALUES (?, ?, 'ITEST-094B-TENT', 1, 1000, 1000, 0, 1000)",
      [(order as unknown as { insertId: number }).insertId, productId]
    );
    lineId = (line as unknown as { insertId: number }).insertId;

    expect((await ownReviews(db, BEA)).eligible).toHaveLength(1);
    expect(
      await db.transaction((tx) =>
        createReview(tx, { ...GOOD, userId: MOD, orderItemId: lineId })
      )
    ).toBe('REVIEW_ORDER_NOT_OWNED');
    const saved = await db.transaction((tx) =>
      createReview(tx, { ...GOOD, userId: BEA, orderItemId: lineId })
    );
    expect(saved).toMatchObject({ status: 'PENDING' });
    expect(
      await db.transaction((tx) =>
        createReview(tx, { ...GOOD, userId: BEA, orderItemId: lineId })
      )
    ).toBe('REVIEW_PRODUCT_ALREADY_REVIEWED');
    // Waiting: not in the public list, not in the block of the page, but in the queue and the account.
    const query = { limit: 10, cursor: null, rating: null };
    expect(
      (await publishedReviews(db, 'itest-094b-tent', query))?.items
    ).toEqual([]);
    expect(await productReviewBlock(db, 'itest-094b-tent')).toBeUndefined();
    expect((await ownReviews(db, BEA)).eligible).toEqual([]);
    const queued = await reviewQueue(db, {
      limit: 10,
      cursor: null,
      status: 'PENDING',
    });
    expect(queued.items.map((item) => item.displayName)).toContain(
      'Beatriz S.'
    );
    // FC 105 F2: the words find it by what it shows, the state read in the language asked.
    const searched = async (q: string, lang?: 'es-MX' | 'en') =>
      (
        await reviewQueue(db, {
          limit: 50,
          cursor: null,
          status: null,
          q,
          lang,
        })
      ).items.map((item) => item.displayName);
    for (const [q, lang] of [
      ['beatriz', undefined],
      ['itest-094b', undefined],
      ['yek-2026-rev00002', undefined],
      ['en revisión', 'es-MX'],
      ['under review', 'en'],
    ] as const) {
      expect(await searched(q, lang)).toContain('Beatriz S.');
    }
    expect(await searched('en revisión', 'en')).not.toContain('Beatriz S.');
    expect(await searched('zzz-nadie')).toEqual([]);
  });

  it('publishes, shows the average and the latest, and sends an edit back to the queue', async () => {
    const [{ id }] = await db.query<{ id: number }>(
      'SELECT id FROM product_reviews WHERE order_item_id = ?',
      [lineId]
    );
    await db.transaction((tx) =>
      moderateReview(tx, { id, action: 'APPROVE', actor }, NOW)
    );
    const block = await productReviewBlock(db, 'itest-094b-tent');
    expect(block).toMatchObject({
      averageRating: 4,
      reviewCount: 1,
      recentReviews: [{ id, displayName: 'Beatriz S.', verified: true }],
    });
    const [audited] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_log WHERE entity_type = 'reviews' AND entity_id = ?",
      [String(id)]
    );
    expect(Number(audited.n)).toBe(1);
    expect(
      await db.transaction((tx) =>
        editReview(tx, { ...GOOD, id, userId: BEA, title: 'Mejor aún' }, NOW)
      )
    ).toEqual({ id, status: 'PENDING' });
    expect(await productReviewBlock(db, 'itest-094b-tent')).toBeUndefined();
  });

  it('keeps the review for the page without a name when the account is cancelled', async () => {
    const [{ id }] = await db.query<{ id: number }>(
      'SELECT id FROM product_reviews WHERE order_item_id = ?',
      [lineId]
    );
    await db.transaction((tx) =>
      moderateReview(tx, { id, action: 'APPROVE', actor }, NOW)
    );
    await db.transaction((tx) => deleteAccount(tx, BEA));
    const page = await publishedReviews(db, 'itest-094b-tent', {
      limit: 10,
      cursor: null,
      rating: null,
    });
    expect(page?.items).toMatchObject([
      { id, displayName: 'Cliente verificado', title: 'Mejor aún' },
    ]);
    await db.query('DELETE FROM users WHERE id = ?', [MOD]);
  });
});

describe('migration 031 on real SQL: blocking and legal hold of orders (FC 095 F0)', () => {
  const CLERK = 'f0950000-0000-4000-8000-0000000000d1';
  const CHECKER = 'f0950000-0000-4000-8000-0000000000d2';

  it('gives every order the three columns, none of them set, and the index of the retention reads', async () => {
    const columns = await db.query<{
      name: string;
      nullable: string;
      fallback: string | null;
    }>(
      "SELECT COLUMN_NAME AS name, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS fallback FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND COLUMN_NAME IN ('blocked_at', 'legal_hold', 'legal_hold_reason') ORDER BY COLUMN_NAME"
    );
    expect(columns.map((c) => [c.name, c.nullable])).toEqual([
      ['blocked_at', 'YES'],
      ['legal_hold', 'NO'],
      ['legal_hold_reason', 'YES'],
    ]);
    expect(columns.find((c) => c.name === 'legal_hold')?.fallback).toBe('0');
    const index = await db.query<{ column_name: string }>(
      "SELECT COLUMN_NAME AS column_name FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND INDEX_NAME = 'idx_orders_retention' ORDER BY SEQ_IN_INDEX"
    );
    expect(index.map((row) => row.column_name)).toEqual([
      'blocked_at',
      'legal_hold',
      'created_at',
    ]);
  });

  it('lets a cash shift outlive the return it paid out: the movement stays and loses only the link', async () => {
    for (const [id, mail] of [
      [CLERK, 'clerk95a@example.test'],
      [CHECKER, 'checker95a@example.test'],
    ])
      await db.query(
        "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, '$argon2id$x', 'Prueba Retención')",
        [id, mail]
      );
    const order = await db.query(
      "INSERT INTO orders (location_id, order_number, status_id, is_test, payment_method_id, shipping_zone_id, items_base_mxn_cents, items_tax_mxn_cents, items_total_mxn_cents, shipping_base_mxn_cents, shipping_tax_mxn_cents, shipping_total_mxn_cents, total_mxn_cents, customer_name_enc, customer_email_enc, customer_phone_enc, shipping_address_enc, customer_email_hmac, access_token_hash, privacy_consent_at, expires_at, paid_at, payment_resource_id, carrier, tracking_number, shipped_at, delivered_at) SELECT (SELECT id FROM store_locations WHERE is_web_fulfillment = 1), 'YEK-2026-RET95001', (SELECT id FROM order_statuses WHERE code = 'DELIVERED'), 0, (SELECT MIN(id) FROM payment_methods), (SELECT MIN(id) FROM shipping_zones), 1000, 0, 1000, 0, 0, 0, 1000, UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX(SHA2('ret95-mail', 256)), UNHEX(SHA2('ret95-token', 256)), UTC_TIMESTAMP(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY), UTC_TIMESTAMP(), 'ret95-pay', 'dhl', 'TRK95', UTC_TIMESTAMP(), UTC_TIMESTAMP()"
    );
    const orderId = (order as unknown as { insertId: number }).insertId;
    const returned = await db.query(
      "INSERT INTO order_returns (location_id, order_id, status, reason, refund_mxn_cents, restock, prepared_by, confirmed_by, prepared_at, confirmed_at) VALUES ((SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 'REFUNDED', 'DEFECT', 1000, 1, ?, ?, NOW(), NOW())",
      [orderId, CLERK, CHECKER]
    );
    const returnId = (returned as unknown as { insertId: number }).insertId;
    const shift = await db.query(
      'INSERT INTO pos_shifts (location_id, cashier_user_id, opening_cash_mxn_cents) VALUES ((SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 5000)',
      [CLERK]
    );
    const shiftId = (shift as unknown as { insertId: number }).insertId;
    await db.query(
      "INSERT INTO pos_cash_movements (shift_id, type, amount_mxn_cents, reason, authorized_by_user_id, return_id) VALUES (?, 'OUT', 1000, 'Reembolso en caja', ?, ?)",
      [shiftId, CLERK, returnId]
    );
    await db.query('DELETE FROM order_returns WHERE id = ?', [returnId]);
    const [movement] = await db.query<{
      return_id: number | null;
      amount: number;
    }>(
      'SELECT return_id, amount_mxn_cents AS amount FROM pos_cash_movements WHERE shift_id = ?',
      [shiftId]
    );
    expect([movement.return_id, Number(movement.amount)]).toEqual([null, 1000]);
    await db.query('DELETE FROM pos_cash_movements WHERE shift_id = ?', [
      shiftId,
    ]);
    await db.query('DELETE FROM pos_shifts WHERE id = ?', [shiftId]);
    await db.query('DELETE FROM orders WHERE id = ?', [orderId]);
    await db.query('DELETE FROM users WHERE id IN (?, ?)', [CLERK, CHECKER]);
  });

  it('holds the permission for the owner alone, so no administrator can grant it', async () => {
    const holders = await db.query<{ role_id: string }>(
      "SELECT role_id FROM role_permissions WHERE permission_id = 'orders:retention'"
    );
    expect(holders.map((row) => row.role_id)).toEqual(['owner']);
  });
});

describe('the order retention on real SQL (FC 095 F1)', () => {
  const CLERK = 'f0950000-0000-4000-8000-0000000000c1';
  const BUYER = 'f0950000-0000-4000-8000-0000000000c2';
  const CHECKER = 'f0950000-0000-4000-8000-0000000000c3';
  const OWNER = { userId: CLERK, ip: null };
  /** After the 1st of May of 2036: every order of 2025 is due, none of 2026 (the rest of the suite). */
  const NOW = new Date('2036-06-01T12:00:00Z');
  const ids: Record<string, number> = {};

  /** The rows this block seeds must not outlive it: the other suites read whole tables. */
  afterAll(async () => {
    await db.query(
      "DELETE i FROM order_return_items i JOIN order_returns r ON r.id = i.return_id JOIN orders o ON o.id = r.order_id WHERE o.order_number LIKE 'YEK-2026-RET0%'"
    );
    await db.query(
      "DELETE r FROM order_returns r JOIN orders o ON o.id = r.order_id WHERE o.order_number LIKE 'YEK-2026-RET0%'"
    );
    await db.query(
      "DELETE i FROM order_invoices i JOIN orders o ON o.id = i.order_id WHERE o.order_number LIKE 'YEK-2026-RET0%'"
    );
    await db.query(
      "DELETE r FROM invoice_requests r JOIN orders o ON o.id = r.order_id WHERE o.order_number LIKE 'YEK-2026-RET0%'"
    );
    await db.query(
      "DELETE i FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.order_number LIKE 'YEK-2026-RET0%'"
    );
    await db.query(
      "DELETE e FROM outbox_events e JOIN orders o ON o.id = JSON_VALUE(e.payload, '$.orderId') WHERE o.order_number LIKE 'YEK-2026-RET0%'"
    );
    await db.query(
      "DELETE FROM orders WHERE order_number LIKE 'YEK-2026-RET0%'"
    );
    await db.query(
      'DELETE FROM pos_cash_movements WHERE shift_id IN (SELECT id FROM pos_shifts WHERE cashier_user_id = ?)',
      [CLERK]
    );
    await db.query('DELETE FROM pos_shifts WHERE cashier_user_id = ?', [CLERK]);
    await db.query(
      "DELETE FROM product_reviews WHERE title = 'Excelente' AND order_item_id IS NULL"
    );
    await db.query('DELETE FROM users WHERE id IN (?, ?, ?)', [
      CLERK,
      BUYER,
      CHECKER,
    ]);
  });

  /** One order of the suite: a status of `order_statuses`, a creation date and a buyer. */
  async function order(
    number: string,
    status: 'DELIVERED' | 'PENDING_PAYMENT',
    createdAt: string,
    userId: string | null
  ) {
    const delivered = status === 'DELIVERED';
    const result = await db.query(
      "INSERT INTO orders (location_id, order_number, user_id, status_id, is_test, payment_method_id, shipping_zone_id, items_base_mxn_cents, items_tax_mxn_cents, items_total_mxn_cents, shipping_base_mxn_cents, shipping_tax_mxn_cents, shipping_total_mxn_cents, total_mxn_cents, customer_name_enc, customer_email_enc, customer_phone_enc, shipping_address_enc, customer_email_hmac, access_token_hash, privacy_consent_at, expires_at, created_at, paid_at, payment_resource_id, carrier, tracking_number, shipped_at, delivered_at) SELECT (SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, ?, (SELECT id FROM order_statuses WHERE code = ?), 0, (SELECT MIN(id) FROM payment_methods), (SELECT MIN(id) FROM shipping_zones), 1000, 0, 1000, 0, 0, 0, 1000, UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX(SHA2(CONCAT(?, '-mail'), 256)), UNHEX(SHA2(CONCAT(?, '-token'), 256)), UTC_TIMESTAMP(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY), ?, IF(?, UTC_TIMESTAMP(), NULL), IF(?, CONCAT('ret95-', ?), NULL), IF(?, 'dhl', NULL), IF(?, 'TRK95', NULL), IF(?, UTC_TIMESTAMP(), NULL), IF(?, UTC_TIMESTAMP(), NULL)",
      [
        number,
        userId,
        status,
        number,
        number,
        createdAt,
        delivered,
        delivered,
        number,
        delivered,
        delivered,
        delivered,
        delivered,
      ]
    );
    const id = (result as unknown as { insertId: number }).insertId;
    ids[number] = id;
    return id;
  }

  it('hides the orders of a deleted account and keeps who they belonged to out of them', async () => {
    for (const [id, mail] of [
      [CLERK, 'clerk95@example.test'],
      [BUYER, 'buyer95@example.test'],
      [CHECKER, 'checker95@example.test'],
    ])
      await db.query(
        "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, '$argon2id$x', 'Prueba Retención')",
        [id, mail]
      );
    await order('YEK-2026-RET00001', 'DELIVERED', '2025-03-01 12:00:00', BUYER);
    await order('YEK-2026-RET00002', 'DELIVERED', '2025-04-01 12:00:00', null);
    await db.transaction((tx) => deleteAccount(tx, BUYER));
    const rows = await db.query<{
      order_number: string;
      user_id: string | null;
      blocked: number;
    }>(
      "SELECT order_number, user_id, blocked_at IS NOT NULL AS blocked FROM orders WHERE order_number LIKE 'YEK-2026-RET0%' ORDER BY order_number"
    );
    // The panel does not list the blocked order, unless it asks for it; the guest order stays.
    const panel = async (includeBlocked: boolean) =>
      (
        await listOrders(
          db,
          { locationIds: [WEB], status: null, includeBlocked },
          { limit: 50, cursor: null }
        )
      ).items.map((item) => item.orderNumber);
    expect(await panel(false)).not.toContain('YEK-2026-RET00001');
    expect(await panel(false)).toContain('YEK-2026-RET00002');
    expect(await panel(true)).toContain('YEK-2026-RET00001');
    const found = await findOrder(db, 'YEK-2026-RET00001');
    expect(found?.blocked).toBe(true);
    expect((await findOrder(db, 'YEK-2026-RET00002'))?.blocked).toBe(false);
    // The account went, so the order lost its name; it was blocked first. A guest order is not.
    expect(rows.map((row) => [row.user_id, Number(row.blocked)])).toEqual([
      [null, 1],
      [null, 0],
    ]);
  });

  it('previews only what is due, finished, free of holds and of open returns or invoice requests', async () => {
    await order('YEK-2026-RET00003', 'DELIVERED', '2025-05-01 12:00:00', null);
    await order('YEK-2026-RET00004', 'DELIVERED', '2026-05-01 12:00:00', null);
    await order(
      'YEK-2026-RET00005',
      'PENDING_PAYMENT',
      '2025-05-02 12:00:00',
      null
    );
    await order('YEK-2026-RET00006', 'DELIVERED', '2025-05-03 12:00:00', null);
    await order('YEK-2026-RET00007', 'DELIVERED', '2025-05-04 12:00:00', null);
    await order('YEK-2026-RET00008', 'DELIVERED', '2025-05-05 12:00:00', null);
    expect(
      await db.transaction((tx) =>
        setOrderLegalHold(
          tx,
          'YEK-2026-RET00006',
          true,
          'Litigio abierto',
          OWNER
        )
      )
    ).toBeNull();
    await db.query(
      "INSERT INTO order_returns (location_id, order_id, reason) VALUES ((SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 'DEFECT')",
      [ids['YEK-2026-RET00007']]
    );
    await db.query(
      "INSERT INTO invoice_requests (order_id, rfc, legal_name_enc, tax_system, postal_code_enc, cfdi_use, email_for_invoice_enc, email_for_invoice_hmac, status) VALUES (?, 'XAXX010101000', UNHEX('00'), '616', UNHEX('00'), 'G03', UNHEX('00'), SHA2('inv95', 256), 'PENDING')",
      [ids['YEK-2026-RET00008']]
    );
    const preview = await previewEligibleOrders(db, NOW, 100);
    expect(preview.orderNumbers).toEqual([
      'YEK-2026-RET00001',
      'YEK-2026-RET00002',
      'YEK-2026-RET00003',
    ]);
    expect(preview.cutoff).toEqual(new Date('2026-01-01T06:00:00Z'));
    // The same clock before the 1st of May of 2036 finds none of 2025.
    expect(
      (await previewEligibleOrders(db, new Date('2036-04-30T12:00:00Z'), 100))
        .count
    ).toBe(0);
  });

  it('refuses a hold without a reason, an order that does not exist, and lifts it again', async () => {
    expect(
      await db.transaction((tx) =>
        setOrderLegalHold(tx, 'YEK-2026-RET00006', true, '  ', OWNER)
      )
    ).toBe('LEGAL_HOLD_REASON_REQUIRED');
    expect(
      await db.transaction((tx) =>
        setOrderLegalHold(
          tx,
          'YEK-0000-NONE0000',
          true,
          'Litigio abierto',
          OWNER
        )
      )
    ).toBe('ORDER_NOT_FOUND');
    const [held] = await db.query<{ legal_hold: number; reason: string }>(
      "SELECT legal_hold, legal_hold_reason AS reason FROM orders WHERE order_number = 'YEK-2026-RET00006'"
    );
    expect([Number(held.legal_hold), held.reason]).toEqual([
      1,
      'Litigio abierto',
    ]);
    const [audited] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'ORDER_LEGAL_HOLD_UPDATED' AND entity_id = 'YEK-2026-RET00006' AND after_state NOT LIKE '%Litigio%'"
    );
    expect(Number(audited.n)).toBe(1);
  });

  it('erases an order with everything that hung on it, and leaves the cash shift, the review and the rest', async () => {
    const orderId = ids['YEK-2026-RET00003'] as number;
    await db.query(
      "INSERT INTO order_items (order_id, product_id, sku, quantity, unit_price_mxn_cents, line_base_mxn_cents, line_tax_mxn_cents, line_total_mxn_cents) SELECT ?, id, sku, 1, 1000, 1000, 0, 1000 FROM products WHERE slug = 'itest-094b-tent'",
      [orderId]
    );
    const [{ id: lineId }] = await db.query<{ id: number }>(
      'SELECT id FROM order_items WHERE order_id = ?',
      [orderId]
    );
    const returned = await db.query(
      "INSERT INTO order_returns (location_id, order_id, status, reason, refund_mxn_cents, restock, prepared_by, confirmed_by, prepared_at, confirmed_at) VALUES ((SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 'REFUNDED', 'DEFECT', 1000, 1, ?, ?, NOW(), NOW())",
      [orderId, CLERK, CHECKER]
    );
    const returnId = (returned as unknown as { insertId: number }).insertId;
    await db.query(
      'INSERT INTO order_return_items (return_id, order_item_id, quantity) VALUES (?, ?, 1)',
      [returnId, lineId]
    );
    const requested = await db.query(
      "INSERT INTO invoice_requests (order_id, rfc, legal_name_enc, tax_system, postal_code_enc, cfdi_use, email_for_invoice_enc, email_for_invoice_hmac, status) VALUES (?, 'XAXX010101000', UNHEX('00'), '616', UNHEX('00'), 'G03', UNHEX('00'), SHA2('inv95b', 256), 'COMPLETED')",
      [orderId]
    );
    await db.query(
      "INSERT INTO order_invoices (invoice_request_id, order_id, uuid, rfc_issuer, rfc_receiver, total_cents, stamped_at, xml_filename, xml_data, xml_sha256, pdf_filename, pdf_data, pdf_sha256, uploaded_by_user_id) VALUES (?, ?, '11111111-2222-3333-4444-555555555555', 'XAXX010101000', 'XAXX010101000', 1000, NOW(), 'f.xml', 'x', SHA2('x', 256), 'f.pdf', 'p', SHA2('p', 256), ?)",
      [(requested as unknown as { insertId: number }).insertId, orderId, CLERK]
    );
    await db.query(
      "INSERT INTO payment_events (order_id, processor_id, event_id, event_type) VALUES (?, (SELECT MIN(id) FROM payment_processors), 'evt-ret95', 'charge.succeeded')",
      [orderId]
    );
    await db.query(
      "INSERT INTO outbox_events (event_type, payload, status, sent_at) VALUES ('ORDER_CONFIRMED', ?, 'SENT', NOW()), ('ORDER_CONFIRMED', ?, 'PENDING', NULL)",
      [
        JSON.stringify({ orderId }),
        JSON.stringify({ orderId: ids['YEK-2026-RET00004'] }),
      ]
    );
    const shift = await db.query(
      'INSERT INTO pos_shifts (location_id, cashier_user_id, opening_cash_mxn_cents) VALUES ((SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 5000)',
      [CLERK]
    );
    const shiftId = (shift as unknown as { insertId: number }).insertId;
    await db.query(
      "INSERT INTO pos_cash_movements (shift_id, type, amount_mxn_cents, reason, authorized_by_user_id, return_id) VALUES (?, 'OUT', 1000, 'Reembolso en caja', ?, ?)",
      [shiftId, CLERK, returnId]
    );
    const review = await db.query(
      "INSERT INTO product_reviews (product_id, order_item_id, rating, title, body, display_name, locale) SELECT product_id, id, 5, 'Excelente', 'Cumple lo que promete', 'Cliente verificado', 'es-MX' FROM order_items WHERE id = ?",
      [lineId]
    );
    const reviewId = (review as unknown as { insertId: number }).insertId;

    expect(
      await db.transaction((tx) => purgeEligibleOrders(tx, NOW, 100, OWNER))
    ).toBe(3);

    const left = async (sql: string, ...params: unknown[]) =>
      Number((await db.query<{ n: number }>(sql, params))[0]?.n);
    for (const table of [
      'order_items',
      'order_returns',
      'order_invoices',
      'invoice_requests',
      'payment_events',
    ]) {
      expect(
        await left(
          `SELECT COUNT(*) AS n FROM ${table} WHERE order_id = ?`,
          orderId
        )
      ).toBe(0);
    }
    expect(
      await left('SELECT COUNT(*) AS n FROM orders WHERE id = ?', orderId)
    ).toBe(0);
    expect(
      await left(
        'SELECT COUNT(*) AS n FROM order_return_items WHERE return_id = ?',
        returnId
      )
    ).toBe(0);
    // The mail already sent went; the one waiting, which names another order, stays.
    expect(
      await left(
        "SELECT COUNT(*) AS n FROM outbox_events WHERE event_type = 'ORDER_CONFIRMED' AND JSON_VALUE(payload, '$.orderId') = ?",
        String(orderId)
      )
    ).toBe(0);
    expect(
      await left(
        "SELECT COUNT(*) AS n FROM outbox_events WHERE status = 'PENDING' AND JSON_VALUE(payload, '$.orderId') = ?",
        String(ids['YEK-2026-RET00004'])
      )
    ).toBe(1);
    // The cash shift keeps its movement and its totals; only the link to the return is gone.
    const [movement] = await db.query<{
      return_id: number | null;
      amount: number;
    }>(
      'SELECT return_id, amount_mxn_cents AS amount FROM pos_cash_movements WHERE shift_id = ?',
      [shiftId]
    );
    expect([movement.return_id, Number(movement.amount)]).toEqual([null, 1000]);
    // The review stays, without its line, so it can still be read and moderated.
    const [kept] = await db.query<{
      order_item_id: number | null;
      status: string;
    }>('SELECT order_item_id, status FROM product_reviews WHERE id = ?', [
      reviewId,
    ]);
    expect([kept.order_item_id, kept.status]).toEqual([null, 'PENDING']);
    // What was not due stays: young, held, moving, or with an open return or invoice request.
    for (const number of [
      'YEK-2026-RET00004',
      'YEK-2026-RET00005',
      'YEK-2026-RET00006',
      'YEK-2026-RET00007',
      'YEK-2026-RET00008',
    ]) {
      expect(
        await left(
          'SELECT COUNT(*) AS n FROM orders WHERE order_number = ?',
          number
        )
      ).toBe(1);
    }
    const [trace] = await db.query<{ after_state: string }>(
      "SELECT after_state FROM audit_log WHERE action = 'ORDERS_RETENTION_PURGED'"
    );
    expect(JSON.parse(trace.after_state)).toEqual({
      purged: 3,
      cutoff: '2026-01-01T06:00:00.000Z',
    });
  });

  it('has nothing left to erase once the batch is gone, and writes nothing', async () => {
    expect(
      await db.transaction((tx) => purgeEligibleOrders(tx, NOW, 100, OWNER))
    ).toBe(0);
    const [{ n }] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'ORDERS_RETENTION_PURGED'"
    );
    expect(Number(n)).toBe(1);
  });

  it('leaves a blocked order out of the returns board, the invoice queue and files, the customer metrics and the counter receipt unless the gate let the reading in (FC 096 T2.2)', async () => {
    const number = 'YEK-2026-RET00090';
    const sealKey = Buffer.alloc(32, 1);
    const orderId = await order(
      number,
      'DELIVERED',
      '2026-05-01 12:00:00',
      CHECKER
    );
    await db.query(
      "INSERT INTO order_returns (location_id, order_id, reason) VALUES ((SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 'DEFECT')",
      [orderId]
    );
    const requested = await db.query(
      "INSERT INTO invoice_requests (order_id, rfc, legal_name_enc, tax_system, postal_code_enc, cfdi_use, email_for_invoice_enc, email_for_invoice_hmac, status) VALUES (?, 'XAXX010101000', ?, '616', ?, 'G03', ?, SHA2('inv96', 256), 'COMPLETED')",
      [
        orderId,
        encryptPii(sealKey, number, 'fiscal_legal_name', 'Prueba SA'),
        encryptPii(sealKey, number, 'fiscal_postal_code', '06600'),
        encryptPii(sealKey, number, 'invoice_email', 'f@example.test'),
      ]
    );
    await db.query(
      "INSERT INTO order_invoices (invoice_request_id, order_id, uuid, rfc_issuer, rfc_receiver, total_cents, stamped_at, xml_filename, xml_data, xml_sha256, pdf_filename, pdf_data, pdf_sha256, uploaded_by_user_id) VALUES (?, ?, '66666666-2222-3333-4444-555555555555', 'XAXX010101000', 'XAXX010101000', 1000, NOW(), 'g.xml', 'x', SHA2('x', 256), 'g.pdf', 'p', SHA2('p', 256), ?)",
      [(requested as unknown as { insertId: number }).insertId, orderId, CLERK]
    );
    const pos = await order(
      'YEK-2026-RET00091',
      'DELIVERED',
      '2026-05-02 12:00:00',
      null
    );
    await db.query("UPDATE orders SET channel = 'pos' WHERE id = ?", [pos]);
    const seen = async (includeBlocked: boolean) => ({
      board: (
        await listReturns(db, {
          locationIds: [WEB],
          status: null,
          includeBlocked,
          channel: null,
          limit: 100,
          cursor: null,
        })
      ).items.some((item) => item.orderNumber === number),
      queue: (
        await listInvoiceRequests(db, sealKey, {
          search: number,
          includeBlocked,
          limit: 50,
          cursor: null,
        })
      ).items.some((item) => item.orderNumber === number),
      file:
        (await readInvoiceFile(db, number, 'xml', null, includeBlocked)) !==
        null,
      orders: (await metricsOf(db, [CHECKER])).get(CHECKER)?.orderCount ?? 0,
      receipt: (await posReceipt(db, 'YEK-2026-RET00091', 58)) !== null,
    });
    expect(await seen(false)).toEqual({
      board: true,
      queue: true,
      file: true,
      orders: 1,
      receipt: true,
    });
    await db.query(
      'UPDATE orders SET blocked_at = UTC_TIMESTAMP() WHERE id IN (?, ?)',
      [orderId, pos]
    );
    expect(await seen(false)).toEqual({
      board: false,
      queue: false,
      file: false,
      orders: 0,
      receipt: false,
    });
    // The gate lets the three staff readings in; the metrics and the receipt have no way in.
    expect(await seen(true)).toEqual({
      board: true,
      queue: true,
      file: true,
      orders: 0,
      receipt: false,
    });
  });
});

describe('migration 032 and the maintenance window on real SQL (FC 099 F1)', () => {
  const ADMIN = 'f0990000-0000-4000-8000-0000000000a1';
  const PENDING = 'YEK-2026-MNT99001';
  const OVERDUE = 'YEK-2026-MNT99002';
  const MAILS =
    "SELECT event_type FROM outbox_events WHERE event_type LIKE 'MAINTENANCE_%' AND JSON_VALUE(payload, '$.userId') = ? ORDER BY id";

  /** A pending order of the rehearsal, whose reservation ends after the given minutes. */
  const pendingOrder = (number: string, minutes: number) =>
    db.query(
      "INSERT INTO orders (location_id, order_number, status_id, is_test, payment_method_id, shipping_zone_id, items_base_mxn_cents, items_tax_mxn_cents, items_total_mxn_cents, shipping_base_mxn_cents, shipping_tax_mxn_cents, shipping_total_mxn_cents, total_mxn_cents, customer_name_enc, customer_email_enc, customer_phone_enc, shipping_address_enc, customer_email_hmac, access_token_hash, privacy_consent_at, expires_at) SELECT (SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 1, 1, (SELECT MIN(id) FROM payment_methods), (SELECT MIN(id) FROM shipping_zones), 1000, 0, 1000, 0, 0, 0, 1000, UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX(SHA2(CONCAT(?, '-mail'), 256)), UNHEX(SHA2(CONCAT(?, '-token'), 256)), DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 MINUTE), DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE)",
      [number, number, number, minutes]
    );
  const orderOf = async (number: string) =>
    (
      await db.query<{ status_id: number; expires_at: Date }>(
        'SELECT status_id, expires_at FROM orders WHERE order_number = ?',
        [number]
      )
    )[0];

  it('keeps a single row, seeded off, and refuses a window without its end or from an unknown source', async () => {
    const rows = await db.query<{ id: number; active: number }>(
      'SELECT id, active FROM store_maintenance'
    );
    expect(rows.map((row) => [Number(row.id), Number(row.active)])).toEqual([
      [1, 0],
    ]);
    await expect(
      db.query('INSERT INTO store_maintenance (id) VALUES (2)')
    ).rejects.toThrow();
    await expect(
      db.query(
        'UPDATE store_maintenance SET active = 1, started_at = NULL, ends_at = NULL WHERE id = 1'
      )
    ).rejects.toThrow();
    await expect(
      db.query(
        'UPDATE store_maintenance SET active = 1, started_at = UTC_TIMESTAMP(), ends_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE) WHERE id = 1'
      )
    ).rejects.toThrow();
    await expect(
      db.query("UPDATE store_maintenance SET source = 'cron' WHERE id = 1")
    ).rejects.toThrow();
  });

  it('opens a window that stretches the reservations, pauses the sweep, keeps out a deploy and closes itself', async () => {
    await db.query(
      "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, 'admin99@example.test', '$argon2id$x', 'Admin Mantenimiento')",
      [ADMIN]
    );
    await db.query(
      "INSERT INTO user_roles (user_id, role_id) VALUES (?, 'admin')",
      [ADMIN]
    );
    await pendingOrder(PENDING, 5);
    await pendingOrder(OVERDUE, -1);
    const now = new Date();
    try {
      const endsAt = await db.transaction((tx) =>
        enableMaintenance(
          tx,
          {
            reason: 'itest 099',
            publicMessageEs: 'Volvemos pronto.',
            publicMessageEn: 'Back soon.',
            durationMinutes: 60,
          },
          { userId: ADMIN, ip: '127.0.0.1' },
          now
        )
      );
      const window = await readMaintenance(db);
      expect(window).toMatchObject({
        active: true,
        source: 'panel',
        updatedBy: 'Admin Mantenimiento',
      });
      expect(isEffectivelyActive(window, now)).toBe(true);
      // It closes itself: an hour and a second later the same row no longer counts.
      expect(
        isEffectivelyActive(window, new Date(endsAt.getTime() + 1_000))
      ).toBe(false);
      // The pending reservation reaches at least fifteen minutes after the window.
      const stretched = await orderOf(PENDING);
      expect(new Date(stretched.expires_at).getTime()).toBeGreaterThanOrEqual(
        endsAt.getTime() + 15 * MINUTE - 1_000
      );
      // The overdue one is not stretched, and the sweep leaves it alone while the window counts.
      await expect(expireOverdueOrders(db, now)).resolves.toBe(0);
      expect(Number((await orderOf(OVERDUE)).status_id)).toBe(1);
      // A deploy neither overwrites nor closes the window of the panel.
      const deploy = await db.transaction((tx) =>
        startDeployMaintenance(tx, null, now)
      );
      expect(deploy.code).toBe('MANUAL_MAINTENANCE_PRESERVED');
      const end = await db.transaction((tx) =>
        endDeployMaintenance(tx, null, now)
      );
      expect(end.code).toBe('MANUAL_MAINTENANCE_PRESERVED');
      await db.transaction((tx) =>
        disableMaintenance(tx, { userId: ADMIN, ip: '127.0.0.1' }, now)
      );
      expect(isEffectivelyActive(await readMaintenance(db), now)).toBe(false);
      // Closed, the sweep runs again and the overdue order expires.
      await expireOverdueOrders(db, now);
      expect(Number((await orderOf(OVERDUE)).status_id)).toBe(3);
      const audit = await db.query<{ action: string }>(
        "SELECT action FROM audit_log WHERE entity_type = 'maintenance' AND user_id = ? ORDER BY id",
        [ADMIN]
      );
      expect(audit.map((row) => row.action)).toEqual([
        'MAINTENANCE_ENABLED',
        'MAINTENANCE_DISABLED',
      ]);
      const mails = await db.query<{ event_type: string }>(MAILS, [ADMIN]);
      expect(mails.map((row) => row.event_type)).toEqual([
        'MAINTENANCE_ENABLED',
        'MAINTENANCE_DISABLED',
      ]);
      // The deploy's own window: fifteen minutes, without an account, closed by the deploy.
      const started = await db.transaction((tx) =>
        startDeployMaintenance(tx, null, now)
      );
      expect(started.code).toBe('DEPLOY_MAINT_APPLIED');
      expect(await readMaintenance(db)).toMatchObject({
        active: true,
        source: 'deploy',
        updatedBy: null,
      });
      const ended = await db.transaction((tx) =>
        endDeployMaintenance(tx, null, now)
      );
      expect(ended.code).toBe('DEPLOY_MAINT_APPLIED');
    } finally {
      await db.query(
        "UPDATE store_maintenance SET active = 0, reason = '', public_message_es = '', public_message_en = '', started_at = NULL, ends_at = NULL, updated_by = NULL, source = 'panel' WHERE id = 1"
      );
      await db.query(
        "DELETE FROM outbox_events WHERE event_type LIKE 'MAINTENANCE_%' OR (event_type = 'ORDER_EXPIRED' AND JSON_VALUE(payload, '$.orderId') IN (SELECT id FROM orders WHERE order_number IN (?, ?)))",
        [PENDING, OVERDUE]
      );
      await db.query('DELETE FROM orders WHERE order_number IN (?, ?)', [
        PENDING,
        OVERDUE,
      ]);
      await db.query("DELETE FROM audit_log WHERE entity_type = 'maintenance'");
      await db.query('DELETE FROM user_roles WHERE user_id = ?', [ADMIN]);
      await db.query('DELETE FROM users WHERE id = ?', [ADMIN]);
    }
  });
});

describe('migration 033 and the mail panel on real SQL (FC 102 F0, T2.1)', () => {
  const ADMIN = 'f1020000-0000-4000-8000-0000000000b1';

  it('grants mail:templates to the owner and the administrators only', async () => {
    const grants = await db.query<{ role_id: string }>(
      "SELECT role_id FROM role_permissions WHERE permission_id = 'mail:templates' ORDER BY role_id"
    );
    expect(grants.map((row) => row.role_id)).toEqual(['admin', 'owner']);
  });

  it('refuses an unknown language and paragraphs that are not JSON, and lets go of a deleted editor', async () => {
    await expect(
      db.query(
        "INSERT INTO mail_templates (event_type, locale, subject, heading, paragraphs_json) VALUES ('ORDER_CONFIRMED', 'fr', 'a', 'b', '[]')"
      )
    ).rejects.toThrow();
    await expect(
      db.query(
        "INSERT INTO mail_templates (event_type, locale, subject, heading, paragraphs_json) VALUES ('ORDER_CONFIRMED', 'en', 'a', 'b', 'not json')"
      )
    ).rejects.toThrow();
    await db.query(
      "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, 'admin102@example.test', '$argon2id$x', 'Admin Correos')",
      [ADMIN]
    );
    try {
      await db.query(
        "INSERT INTO mail_templates (event_type, locale, subject, heading, paragraphs_json, updated_by) VALUES ('ORDER_CONFIRMED', 'es-MX', 'Pedido {order}', 'Gracias', '[\"Ya lo tenemos.\"]', ?)",
        [ADMIN]
      );
      const templates = await listMailTemplates(db);
      expect(templates).toHaveLength(50);
      expect(
        templates.find(
          (t) => t.eventType === 'ORDER_CONFIRMED' && t.locale === 'es-MX'
        )
      ).toMatchObject({
        source: 'custom',
        version: 1,
        updatedByName: 'Admin Correos',
        paragraphs: ['Ya lo tenemos.'],
      });
      await db.query('DELETE FROM users WHERE id = ?', [ADMIN]);
      const [row] = await db.query<{ updated_by: string | null }>(
        "SELECT updated_by FROM mail_templates WHERE event_type = 'ORDER_CONFIRMED' AND locale = 'es-MX'"
      );
      expect(row.updated_by).toBeNull();
    } finally {
      await db.query('DELETE FROM mail_templates');
      await db.query('DELETE FROM users WHERE id = ?', [ADMIN]);
    }
  });
});

describe('the mail panel writes on real SQL (FC 102 F1, T2.2, T2.3)', () => {
  const ADMIN = 'f1020000-0000-4000-8000-0000000000b2';
  const actor = { userId: ADMIN, ip: '203.0.113.9' };
  const DRAFT = {
    subject: 'Va en camino {order}',
    heading: 'En camino',
    paragraphs: ['Sale con {carrier}, guía {tracking}.'],
  };

  it('saves at version 1 and 2, restores once, traces both without personal data and feeds the dispatcher', async () => {
    await db.query(
      "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, 'admin102b@example.test', '$argon2id$x', 'Admin Correos B')",
      [ADMIN]
    );
    try {
      const first = await db.transaction((tx) =>
        saveMailTemplate(tx, 'ORDER_SHIPPED', 'es-MX', DRAFT, actor)
      );
      expect(first).toMatchObject({
        source: 'custom',
        version: 1,
        updatedByName: 'Admin Correos B',
      });
      const second = await db.transaction((tx) =>
        saveMailTemplate(
          tx,
          'ORDER_SHIPPED',
          'es-MX',
          { ...DRAFT, heading: 'Ya salió' },
          actor
        )
      );
      expect(second).toMatchObject({ version: 2, heading: 'Ya salió' });
      const warn = { warn: () => undefined };
      expect(
        await readStoredOverrides(db, 'ORDER_SHIPPED', warn)
      ).toMatchObject({ 'es-MX': { heading: 'Ya salió' } });

      const refused = await db.transaction((tx) =>
        saveMailTemplate(
          tx,
          'ORDER_SHIPPED',
          'es-MX',
          { ...DRAFT, heading: 'ana@x.test' },
          actor
        )
      );
      expect(refused).toBe('TEMPLATE_CONTENT_INVALID');

      const reset = await db.transaction((tx) =>
        resetMailTemplate(tx, 'ORDER_SHIPPED', 'es-MX', actor)
      );
      expect(reset).toMatchObject({ source: 'default', version: 0 });
      const again = await db.transaction((tx) =>
        resetMailTemplate(tx, 'ORDER_SHIPPED', 'es-MX', actor)
      );
      expect(again).toEqual(reset);
      expect(
        await db.query(
          "SELECT 1 FROM mail_templates WHERE event_type = 'ORDER_SHIPPED'"
        )
      ).toEqual([]);

      const trail = await db.query<{
        action: string;
        entity_id: string;
        before_state: string | null;
        after_state: string | null;
      }>(
        "SELECT action, entity_id, before_state, after_state FROM audit_log WHERE entity_type = 'mail_templates' AND user_id = ? ORDER BY id",
        [ADMIN]
      );
      expect(trail.map((row) => row.action)).toEqual([
        'MAIL_TEMPLATE_UPDATED',
        'MAIL_TEMPLATE_UPDATED',
        'MAIL_TEMPLATE_RESET',
      ]);
      expect(trail[0].entity_id).toBe('ORDER_SHIPPED|es-MX');
      expect(JSON.parse(trail[1].before_state as string)).toMatchObject({
        heading: 'En camino',
        version: 1,
      });
      expect(JSON.parse(trail[2].before_state as string)).toMatchObject({
        heading: 'Ya salió',
        version: 2,
      });
      expect(trail[2].after_state).toBeNull();
      expect(JSON.stringify(trail)).not.toContain('admin102b');
    } finally {
      await db.query('DELETE FROM mail_templates');
      await db.query(
        "DELETE FROM audit_log WHERE entity_type = 'mail_templates'"
      );
      await db.query('DELETE FROM users WHERE id = ?', [ADMIN]);
    }
  });

  it('T1.2 on real rows: a row the gate refuses falls back, and a locked kind is never read', async () => {
    try {
      await db.query(
        "INSERT INTO mail_templates (event_type, locale, subject, heading, paragraphs_json) VALUES ('ORDER_PREPARED', 'en', 'No token', 'Hi', '[\"Hello.\"]'), ('PASSWORD_RESET', 'en', 'x {order}', 'x', '[\"x\"]')"
      );
      const told: object[] = [];
      const log = { warn: (details: object) => told.push(details) };
      expect(await readStoredOverrides(db, 'ORDER_PREPARED', log)).toEqual({});
      expect(told).toEqual([
        {
          eventType: 'ORDER_PREPARED',
          locale: 'en',
          reason: 'FALLBACK_INVALID_OVERRIDE',
        },
      ]);
      expect(await readStoredOverrides(db, 'PASSWORD_RESET', log)).toEqual({});
      const templates = await listMailTemplates(db);
      expect(
        templates.find(
          (t) => t.eventType === 'ORDER_PREPARED' && t.locale === 'en'
        )?.source
      ).toBe('default');
    } finally {
      await db.query('DELETE FROM mail_templates');
    }
  });
});

describe('the panel’s test on real SQL (FC 102 F2, T1.3, T2.4)', () => {
  /** T1.3: the tests one person may queue in an hour. */
  const TEST_MAIL_PER_HOUR = 5;
  const ASKER = 'f1020000-0000-4000-8000-0000000000c1';
  const OTHER = 'f1020000-0000-4000-8000-0000000000c2';
  const testOf = (userId: string, kind = 'ORDER_CONFIRMED') =>
    db.transaction((tx) => testSendMailTemplate(tx, kind, 'es-MX', userId));

  it('queues five an hour per person in outbox_events, counts neither older tests nor another person’s, and refuses an unknown pair', async () => {
    await db.query(
      "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, 'asker102c@example.test', '$argon2id$x', 'Admin Prueba C'), (?, 'other102c@example.test', '$argon2id$x', 'Admin Prueba D')",
      [ASKER, OTHER]
    );
    try {
      // An hour and a minute ago: out of the window, so it does not count.
      await db.query(
        "INSERT INTO outbox_events (event_type, payload, status, created_at) VALUES ('MAIL_TEMPLATE_TEST', ?, 'SENT', NOW() - INTERVAL 61 MINUTE)",
        [
          JSON.stringify({
            kind: 'ORDER_CONFIRMED',
            locale: 'es-MX',
            userId: ASKER,
          }),
        ]
      );
      for (let sent = 0; sent < TEST_MAIL_PER_HOUR; sent += 1) {
        expect(
          await testOf(ASKER, sent === 0 ? 'TOTP_ENABLED' : undefined)
        ).toBe('TEST_MAIL_QUEUED');
      }
      expect(await testOf(ASKER)).toBe('TEST_MAIL_RATE_LIMITED');
      expect(await testOf(OTHER)).toBe('TEST_MAIL_QUEUED');
      expect(
        await db.transaction((tx) =>
          testSendMailTemplate(tx, 'NOPE', 'es-MX', OTHER)
        )
      ).toBe('TEMPLATE_NOT_FOUND');

      const rows = await db.query<{ payload: string; status: string }>(
        "SELECT payload, status FROM outbox_events WHERE event_type = 'MAIL_TEMPLATE_TEST' AND created_at >= NOW() - INTERVAL 1 HOUR ORDER BY id"
      );
      const payloads = rows.map((row) => JSON.parse(row.payload));
      expect(payloads).toHaveLength(TEST_MAIL_PER_HOUR + 1);
      expect(payloads[0]).toEqual({
        kind: 'TOTP_ENABLED',
        locale: 'es-MX',
        userId: ASKER,
      });
      expect(payloads.filter((p) => p.userId === ASKER)).toHaveLength(
        TEST_MAIL_PER_HOUR
      );
      expect(rows.every((row) => row.status === 'PENDING')).toBe(true);
      expect(JSON.stringify(payloads)).not.toContain('@');
    } finally {
      await db.query(
        "DELETE FROM outbox_events WHERE event_type = 'MAIL_TEMPLATE_TEST'"
      );
      await db.query('DELETE FROM users WHERE id IN (?, ?)', [ASKER, OTHER]);
    }
  });
});

describe('migration 034, the scope of a coupon, on real SQL (FC 113 F0, T2.1)', () => {
  const CODE = 'ITEST034';
  let productId = 0;
  let categoryId = 0;

  /** Saves the coupon of this suite with a scope, as the two columns hold it. */
  const save = (product: number | null, category: number | null) =>
    db.query(
      "INSERT INTO coupons (code, discount_type, discount_value, starts_at, ends_at, scope_product_id, scope_category_id) VALUES (?, 'PERCENT', 10, '2000-01-01', '2100-01-01', ?, ?)",
      [CODE, product, category]
    );
  const scopeOf = async () => {
    const [row] = await db.query<{
      scope_product_id: number | null;
      scope_category_id: number | null;
    }>(
      'SELECT scope_product_id, scope_category_id FROM coupons WHERE code = ?',
      [CODE]
    );
    return [row.scope_product_id, row.scope_category_id];
  };

  beforeAll(async () => {
    await addProduct('ITEST-SCOPE', 'itest-scope', 1);
    const [row] = await db.query<{ id: number; category_id: number }>(
      "SELECT id, category_id FROM products WHERE sku = 'ITEST-SCOPE'"
    );
    productId = row.id;
    categoryId = row.category_id;
  });

  afterEach(async () => {
    await db.query('DELETE FROM coupons WHERE code = ?', [CODE]);
  });

  afterAll(async () => {
    await dropProduct(productId);
  });

  it('covers the whole order when nothing names a scope, as before 034 (T0.1)', async () => {
    await db.query(
      "INSERT INTO coupons (code, discount_type, discount_value, starts_at, ends_at) VALUES (?, 'PERCENT', 10, '2000-01-01', '2100-01-01')",
      [CODE]
    );
    expect(await scopeOf()).toEqual([null, null]);
  });

  it('takes one product or one discipline, never both', async () => {
    await save(productId, null);
    expect(await scopeOf()).toEqual([productId, null]);
    await db.query('DELETE FROM coupons WHERE code = ?', [CODE]);
    await save(null, categoryId);
    expect(await scopeOf()).toEqual([null, categoryId]);
    await db.query('DELETE FROM coupons WHERE code = ?', [CODE]);
    await expect(save(productId, categoryId)).rejects.toThrow(
      /ck_coupons_scope_exclusive/
    );
  });

  it('refuses a scope that does not exist, and keeps the product a coupon names', async () => {
    await expect(save(4294967295, null)).rejects.toThrow(/foreign key/i);
    await expect(save(null, 65535)).rejects.toThrow(/foreign key/i);
    await save(productId, null);
    await expect(
      db.query('DELETE FROM products WHERE id = ?', [productId])
    ).rejects.toThrow(/foreign key/i);
  });
});

describe('migration 035, the discount each line sold took, on real SQL (FC 113 F0b, T2.4)', () => {
  const ORDER = 'YEK-2026-DSC00035';
  let productId = 0;
  let orderId = 0;

  const discountOf = async () => {
    const [row] = await db.query<{ discount_mxn_cents: number | null }>(
      'SELECT discount_mxn_cents FROM order_items WHERE order_id = ?',
      [orderId]
    );
    return row.discount_mxn_cents;
  };
  const setDiscount = (cents: number) =>
    db.query(
      'UPDATE order_items SET discount_mxn_cents = ? WHERE order_id = ?',
      [cents, orderId]
    );

  beforeAll(async () => {
    await addProduct('ITEST-035', 'itest-035', 1);
    [{ id: productId }] = await db.query<{ id: number }>(
      "SELECT id FROM products WHERE sku = 'ITEST-035'"
    );
    const order = await db.query(
      "INSERT INTO orders (location_id, order_number, status_id, is_test, payment_method_id, shipping_zone_id, items_base_mxn_cents, items_tax_mxn_cents, items_total_mxn_cents, shipping_base_mxn_cents, shipping_tax_mxn_cents, shipping_total_mxn_cents, total_mxn_cents, customer_name_enc, customer_email_enc, customer_phone_enc, shipping_address_enc, customer_email_hmac, access_token_hash, privacy_consent_at, expires_at) SELECT (SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 1, 0, (SELECT MIN(id) FROM payment_methods), (SELECT MIN(id) FROM shipping_zones), 1000, 0, 1000, 0, 0, 0, 1000, UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX(SHA2('dsc-mail', 256)), UNHEX(SHA2('dsc-token', 256)), UTC_TIMESTAMP(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY)",
      [ORDER]
    );
    orderId = (order as unknown as { insertId: number }).insertId;
    // Written as the API did before 035: the column is not named.
    await db.query(
      "INSERT INTO order_items (order_id, product_id, sku, quantity, unit_price_mxn_cents, line_base_mxn_cents, line_tax_mxn_cents, line_total_mxn_cents) VALUES (?, ?, 'ITEST-035', 1, 1000, 1000, 0, 1000)",
      [orderId, productId]
    );
  });

  afterAll(async () => {
    await db.query('DELETE FROM order_items WHERE order_id = ?', [orderId]);
    await db.query('DELETE FROM orders WHERE id = ?', [orderId]);
    await dropProduct(productId);
  });

  it('leaves a line without a copy when nobody writes one, which is not the same as no discount', async () => {
    expect(await discountOf()).toBeNull();
    await setDiscount(0);
    expect(await discountOf()).toBe(0);
  });

  it('keeps the cents as they are and refuses a negative discount', async () => {
    await setDiscount(199);
    expect(await discountOf()).toBe(199);
    await expect(setDiscount(-1)).rejects.toThrow(/out of range/i);
    expect(await discountOf()).toBe(199);
  });
});

describe('migration 036, the disciplines of a product, on real SQL (FC 114 F0, T2.1)', () => {
  let productId = 0;
  let main = 0;
  let other = 0;

  const links = () =>
    db.query<{ category_id: number; sort_order: number }>(
      'SELECT category_id, sort_order FROM product_categories WHERE product_id = ? ORDER BY sort_order',
      [productId]
    );
  /** The backfill itself, read from the migration so that both can never differ. */
  const backfill = async () => {
    const sql = readFileSync(
      'migrations/036_V0.152.0_FC114-F0_20261219_product_categories.sql',
      'utf8'
    );
    await db.query(
      sql.slice(sql.lastIndexOf('INSERT IGNORE')).replace(/;\s*$/, '')
    );
  };

  beforeAll(async () => {
    await addProduct('ITEST-036', 'itest-036', 1);
    [{ id: productId, category_id: main }] = await db.query<{
      id: number;
      category_id: number;
    }>("SELECT id, category_id FROM products WHERE sku = 'ITEST-036'");
    [{ id: other }] = await db.query<{ id: number }>(
      'SELECT MIN(id) AS id FROM categories WHERE id <> ?',
      [main]
    );
  });

  afterAll(async () => {
    // The backfill links every product of the suite, not only this one.
    await db.query('DELETE FROM product_categories');
    await dropProduct(productId);
  });

  it('links a product to its main discipline once, however many times it runs', async () => {
    expect(await links()).toEqual([]);
    await backfill();
    await backfill();
    expect(await links()).toEqual([{ category_id: main, sort_order: 0 }]);
  });

  it('accepts a second discipline and refuses a repeated one', async () => {
    const link = () =>
      db.query(
        'INSERT INTO product_categories (product_id, category_id, sort_order) VALUES (?, ?, 1)',
        [productId, other]
      );
    await link();
    await expect(link()).rejects.toThrow(/duplicate/i);
    expect(await links()).toEqual([
      { category_id: main, sort_order: 0 },
      { category_id: other, sort_order: 1 },
    ]);
  });

  it('refuses a discipline that does not exist and the deletion of a linked product', async () => {
    await expect(
      db.query(
        'INSERT INTO product_categories (product_id, category_id) VALUES (?, 65535)',
        [productId]
      )
    ).rejects.toThrow(/foreign key/i);
    await expect(
      db.query('DELETE FROM products WHERE id = ?', [productId])
    ).rejects.toThrow(/foreign key/i);
  });
});

describe('migration 043, the featured discipline of a product, on real SQL (FC 144 F0, T2.1)', () => {
  let productId = 0;
  let main = 0;
  let other = 0;

  /** The one statement of a file of the migration, read from it so that both can never differ. */
  const run = (name: string) =>
    db.query(
      readFileSync(`migrations/${name}`, 'utf8')
        .replace(/^--.*$/gm, '')
        .trim()
        .replace(/;$/, '')
    );
  const up = () =>
    run('043_V0.188.0_FC144-F0_20261230_featured_disciplines.sql');
  const feature = (categoryId: number, until: string | null = null) =>
    db.query(
      'UPDATE product_categories SET is_featured = 1, featured_until = ? WHERE product_id = ? AND category_id = ?',
      [until, productId, categoryId]
    );
  const clear = () =>
    db.query(
      'UPDATE product_categories SET is_featured = 0, featured_until = NULL WHERE product_id = ?',
      [productId]
    );
  const featuredColumns = async () => {
    const [{ count }] = await db.query<{ count: number }>(
      "SELECT COUNT(*) AS count FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_categories' AND COLUMN_NAME LIKE '%featured%'"
    );
    return Number(count);
  };

  beforeAll(async () => {
    await addProduct('ITEST-043', 'itest-043', 1);
    [{ id: productId, category_id: main }] = await db.query<{
      id: number;
      category_id: number;
    }>("SELECT id, category_id FROM products WHERE sku = 'ITEST-043'");
    [{ id: other }] = await db.query<{ id: number }>(
      'SELECT MIN(id) AS id FROM categories WHERE id <> ?',
      [main]
    );
    // Written as the API does before F1: the new columns are not named.
    await db.query(
      'INSERT INTO product_categories (product_id, category_id, sort_order) VALUES (?, ?, 0), (?, ?, 1)',
      [productId, main, productId, other]
    );
  });

  afterAll(async () => {
    await db.query('DELETE FROM product_categories WHERE product_id = ?', [
      productId,
    ]);
    await dropProduct(productId);
  });

  it('features nothing by itself, in any of the disciplines of a product', async () => {
    const rows = await db.query(
      'SELECT is_featured, featured_until, featured_marker FROM product_categories WHERE product_id = ?',
      [productId]
    );
    const none = {
      is_featured: 0,
      featured_until: null,
      featured_marker: null,
    };
    expect(rows).toEqual([none, none]);
  });

  it('features a product in one discipline and refuses a second one', async () => {
    await feature(main, '2026-12-31');
    await expect(feature(other)).rejects.toThrow(
      'uq_product_categories_one_featured'
    );
    await clear();
    await feature(other);
    await clear();
  });

  it('refuses a last day without a featured discipline, and a mark that is neither 0 nor 1', async () => {
    await expect(
      db.query(
        "UPDATE product_categories SET featured_until = '2026-12-31' WHERE product_id = ?",
        [productId]
      )
    ).rejects.toThrow('ck_product_categories_featured_until');
    await expect(
      db.query(
        'UPDATE product_categories SET is_featured = 2 WHERE product_id = ? AND category_id = ?',
        [productId, main]
      )
    ).rejects.toThrow('ck_product_categories_featured');
  });

  it('runs twice without a change, and goes down and up keeping the disciplines', async () => {
    await up();
    expect(await featuredColumns()).toBe(3);
    await run('043_down.sql');
    expect(await featuredColumns()).toBe(0);
    await up();
    expect(await featuredColumns()).toBe(3);
    const links = await db.query<{ category_id: number }>(
      'SELECT category_id FROM product_categories WHERE product_id = ? ORDER BY sort_order',
      [productId]
    );
    expect(links.map((link) => link.category_id)).toEqual([main, other]);
  });
});

describe('migration 044, product types and the role of each property, on real SQL (FC 147 F0, T2.1)', () => {
  let productId = 0;
  let typeId = 0;
  let groupId = 0;
  let valueId = 0;

  const up = () =>
    runMigrationFile(
      '044_V0.192.0_FC147-F0_20261231_product_types_and_attribute_roles.sql'
    );
  const addedColumns = async () => {
    const [{ count }] = await db.query<{ count: number }>(
      "SELECT COUNT(*) AS count FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND (TABLE_NAME IN ('product_types', 'product_type_facet_groups') OR (TABLE_NAME = 'products' AND COLUMN_NAME = 'product_type_id') OR (TABLE_NAME = 'product_facet_groups' AND COLUMN_NAME IN ('role', 'requires_document')) OR (TABLE_NAME = 'product_facet_values' AND COLUMN_NAME = 'is_active') OR (TABLE_NAME = 'product_facet_links' AND COLUMN_NAME = 'evidence_url'))"
    );
    return Number(count);
  };
  /** The type and its property, written again after the rollback took them away. */
  const addType = async () => {
    await db.query(
      "INSERT INTO product_types (slug, name_es, name_en) VALUES ('itest-044', 'Tipo 044', 'Type 044')"
    );
    [{ id: typeId }] = await db.query<{ id: number }>(
      "SELECT id FROM product_types WHERE slug = 'itest-044'"
    );
    await db.query(
      'INSERT INTO product_type_facet_groups (product_type_id, group_id) VALUES (?, ?)',
      [typeId, groupId]
    );
  };

  beforeAll(async () => {
    await addProduct('ITEST-044', 'itest-044', 1);
    [{ id: productId }] = await db.query<{ id: number }>(
      "SELECT id FROM products WHERE sku = 'ITEST-044'"
    );
    // Written as the API does before F1: the new columns are not named.
    await db.query(
      "INSERT INTO product_facet_groups (code, name_es, name_en) VALUES ('itest-044', 'Talla 044', 'Size 044')"
    );
    [{ id: groupId }] = await db.query<{ id: number }>(
      "SELECT id FROM product_facet_groups WHERE code = 'itest-044'"
    );
    await db.query(
      "INSERT INTO product_facet_values (group_id, code, value_es, value_en) VALUES (?, 'm', 'M', 'M')",
      [groupId]
    );
    [{ id: valueId }] = await db.query<{ id: number }>(
      'SELECT id FROM product_facet_values WHERE group_id = ?',
      [groupId]
    );
    await db.query(
      'INSERT INTO product_facet_links (product_id, value_id) VALUES (?, ?)',
      [productId, valueId]
    );
    await addType();
  });

  afterAll(async () => {
    await db.query('DELETE FROM product_facet_groups WHERE id = ?', [groupId]);
    await dropProduct(productId);
    await db.query('DELETE FROM product_types WHERE id = ?', [typeId]);
  });

  it('leaves what the running API writes descriptive, active, without document nor type', async () => {
    const [row] = await db.query(
      'SELECT g.role, g.requires_document, v.is_active, k.evidence_url, p.product_type_id FROM product_facet_links k JOIN product_facet_values v ON v.id = k.value_id JOIN product_facet_groups g ON g.id = v.group_id JOIN products p ON p.id = k.product_id WHERE k.product_id = ?',
      [productId]
    );
    expect(row).toEqual({
      role: 'descriptive',
      requires_document: 0,
      is_active: 1,
      evidence_url: null,
      product_type_id: null,
    });
  });

  it('refuses a role it does not know and a variant axis that needs a document', async () => {
    const setGroup = (role: string, requiresDocument: number) =>
      db.query(
        'UPDATE product_facet_groups SET role = ?, requires_document = ? WHERE id = ?',
        [role, requiresDocument, groupId]
      );
    await expect(setGroup('talla', 0)).rejects.toThrow(
      'ck_product_facet_groups_role'
    );
    await expect(setGroup('descriptive', 2)).rejects.toThrow(
      'ck_product_facet_groups_document'
    );
    await expect(setGroup('variant_axis', 1)).rejects.toThrow(
      'ck_product_facet_groups_document_role'
    );
    await setGroup('variant_axis', 0);
    await setGroup('descriptive', 1);
    await setGroup('descriptive', 0);
  });

  it('refuses any mark that is neither 0 nor 1', async () => {
    await expect(
      db.query('UPDATE product_facet_values SET is_active = 2 WHERE id = ?', [
        valueId,
      ])
    ).rejects.toThrow('ck_product_facet_values_active');
    await expect(
      db.query('UPDATE product_types SET is_active = 2 WHERE id = ?', [typeId])
    ).rejects.toThrow('ck_product_types_active');
    await expect(
      db.query(
        'UPDATE product_type_facet_groups SET is_required = 2 WHERE product_type_id = ?',
        [typeId]
      )
    ).rejects.toThrow('ck_ptfg_required');
  });

  it('keeps only a document that is an https address', async () => {
    const setEvidence = (url: string | null) =>
      db.query(
        'UPDATE product_facet_links SET evidence_url = ? WHERE product_id = ?',
        [url, productId]
      );
    await expect(setEvidence('http://example.test/a.pdf')).rejects.toThrow(
      'ck_product_facet_links_evidence'
    );
    await setEvidence('https://example.test/a.pdf');
    await setEvidence(null);
  });

  it('refuses two types with the same slug, and to erase a type that a product has', async () => {
    await expect(addType()).rejects.toThrow('uq_product_types_slug');
    await db.query('UPDATE products SET product_type_id = ? WHERE id = ?', [
      typeId,
      productId,
    ]);
    await expect(
      db.query('DELETE FROM product_types WHERE id = ?', [typeId])
    ).rejects.toThrow('fk_products_product_type');
    await db.query('UPDATE products SET product_type_id = NULL WHERE id = ?', [
      productId,
    ]);
  });

  it('runs twice without a change, and goes down and up keeping the properties of a product', async () => {
    const before = await addedColumns();
    expect(before).toBe(18);
    await up();
    expect(await addedColumns()).toBe(before);
    // 045 points to the types of 044, so it goes down first and comes back last.
    await runMigrationFile('045_down.sql');
    await runMigrationFile('044_down.sql');
    expect(await addedColumns()).toBe(0);
    await up();
    await runMigrationFile(FAMILIES);
    expect(await addedColumns()).toBe(before);
    const links = await db.query(
      'SELECT value_id FROM product_facet_links WHERE product_id = ?',
      [productId]
    );
    expect(links).toEqual([{ value_id: valueId }]);
    await addType();
  });
});

describe('product types, sizes and certificates on real SQL (FC 147 F1, T1.1 to T1.4)', () => {
  const DOC = 'https://maker.example/uiaa-105.pdf';
  const products: Record<string, number> = {};
  const groups: Record<string, number> = {};
  const values: Record<string, number> = {};
  let typeId = 0;

  const addGroup = async (
    name: string,
    role: 'variant_axis' | 'descriptive',
    requiresDocument = false
  ) => {
    const group = await db.transaction((tx) =>
      createFacetGroup(tx, {
        code: `itest-147-${name}`,
        nameEs: name,
        nameEn: name,
        isRequired: false,
        isOrdered: role === 'variant_axis',
        isFilterable: true,
        showOnLanding: false,
        sortOrder: 0,
        role,
        requiresDocument,
      })
    );
    groups[name] = saved<{ id: number }>(group).id;
  };
  const addValue = async (group: string, code: string) => {
    const value = await db.transaction((tx) =>
      createFacetValue(tx, groups[group], {
        code,
        valueEs: code,
        valueEn: code,
        sortOrder: 0,
      })
    );
    values[code] = saved<{ id: number }>(value).id;
  };
  const edit = (sku: string, patch: Parameters<typeof updateProduct>[2]) =>
    db.transaction((tx) => updateProduct(tx, products[sku], patch));
  const editGroup = (
    name: string,
    patch: Parameters<typeof updateFacetGroup>[2]
  ) => db.transaction((tx) => updateFacetGroup(tx, groups[name], patch));
  const editValue = (
    code: string,
    patch: Parameters<typeof updateFacetValue>[2]
  ) => db.transaction((tx) => updateFacetValue(tx, values[code], patch));
  const shown = async (slug: string) =>
    (await findProductProperties(db, slug)).map((row) => row.value_code);
  const asks = (name: string, isRequired = false, sortOrder = 0) => ({
    groupId: groups[name],
    isRequired,
    sortOrder,
  });

  beforeAll(async () => {
    await addProduct('ITEST-147-A', 'itest-147-a', 1);
    await addProduct('ITEST-147-B', 'itest-147-b', 1);
    const rows = await db.query<{ id: number; sku: string }>(
      "SELECT id, sku FROM products WHERE sku LIKE 'ITEST-147-%'"
    );
    for (const row of rows) products[row.sku.slice(-1)] = Number(row.id);
    await addGroup('talla', 'variant_axis');
    await addGroup('color', 'descriptive');
    await addGroup('norma', 'descriptive', true);
    await addValue('talla', 't-26');
    await addValue('talla', 't-27');
    await addValue('color', 'rojo');
    await addValue('color', 'azul');
    await addValue('norma', 'uiaa');
  });

  afterAll(async () => {
    // Every save of a product writes the row of its main discipline.
    await db.query('DELETE FROM product_categories WHERE product_id IN (?)', [
      Object.values(products),
    ]);
    await dropProduct(products.A);
    await dropProduct(products.B);
    await db.query("DELETE FROM product_types WHERE slug LIKE 'itest-147%'");
    await db.query(
      "DELETE FROM product_facet_groups WHERE code LIKE 'itest-147-%'"
    );
  });

  it('T1.1: a type asks for active properties, never for one with a document as required', async () => {
    const type = { slug: 'itest-147', nameEs: 'A', nameEn: 'A', sortOrder: 0 };
    const add = (facetGroups: ReturnType<typeof asks>[]) =>
      db.transaction((tx) => createProductType(tx, { ...type, facetGroups }));
    await expect(add([asks('norma', true)])).resolves.toBe(
      'CAT_DOC_GROUP_CANNOT_BE_REQUIRED'
    );
    await expect(
      add([{ groupId: 999_999, isRequired: false, sortOrder: 0 }])
    ).resolves.toBe('CAT_REFERENCE_INVALID');
    const created = saved<{ id: number; facetGroups: object[] }>(
      await add([asks('norma', false, 1), asks('talla', true, 0)])
    );
    typeId = created.id;
    expect(created.facetGroups).toEqual([
      asks('talla', true, 0),
      asks('norma', false, 1),
    ]);
    await expect(add([])).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
    // One retired since does not stop the edit of a type that had it.
    await editGroup('norma', { isActive: false });
    const again = await db.transaction((tx) =>
      updateProductType(tx, typeId, {
        nameEs: 'Calzado',
        facetGroups: [asks('talla', true, 0), asks('norma', false, 1)],
      })
    );
    expect(saved(again)).toMatchObject({ nameEs: 'Calzado' });
    await editGroup('norma', { isActive: true });
    expect(
      (await listProductTypes(db)).find((one) => one.id === typeId)
    ).toMatchObject({ nameEs: 'Calzado', facetGroups: created.facetGroups });
  });

  it('T1.2: a product takes one size, what its type requires, and the document of a certificate', async () => {
    const size = [values['t-26']];
    await expect(edit('A', { productTypeId: typeId })).resolves.toBe(
      'CAT_REQUIRED_ATTRIBUTE_MISSING'
    );
    await expect(
      edit('A', { facetValueIds: [values['t-26'], values['t-27']] })
    ).resolves.toBe('CAT_VARIANT_AXIS_SINGLE_VALUE');
    await expect(edit('A', { facetValueIds: [values.uiaa] })).resolves.toBe(
      'CAT_DOCUMENT_EVIDENCE_REQUIRED'
    );
    await expect(edit('A', { productTypeId: 999_999 })).resolves.toBe(
      'CAT_REFERENCE_INVALID'
    );
    const done = await edit('A', {
      productTypeId: typeId,
      facetValueIds: [...size, values.uiaa],
      facetEvidences: [{ valueId: values.uiaa, evidenceUrl: DOC }],
    });
    expect(saved(done)).toMatchObject({
      productTypeId: typeId,
      facetEvidences: [{ valueId: values.uiaa, evidenceUrl: DOC }],
    });
  });

  it('keeps the document of a value when a save says nothing of it (O1)', async () => {
    const kept = await edit('A', {
      facetValueIds: [values['t-27'], values.uiaa],
    });
    expect(saved(kept)).toMatchObject({
      facetEvidences: [{ valueId: values.uiaa, evidenceUrl: DOC }],
    });
    await expect(edit('A', { priceMxnCents: PRICE })).resolves.toMatchObject({
      after: { productTypeId: typeId },
    });
  });

  it('T1.4: the store shows an active value, a certificate only with its document, and never its address', async () => {
    expect((await shown('itest-147-a')).sort()).toEqual(['t-27', 'uiaa']);
    const rows = await findProductProperties(db, 'itest-147-a');
    expect(JSON.stringify(rows)).not.toContain('maker.example');
    expect(rows.find((row) => row.value_code === 't-27')).toMatchObject({
      role: 'variant_axis',
      is_ordered: 1,
    });
    await db.query(
      'UPDATE product_facet_links SET evidence_url = NULL WHERE product_id = ? AND value_id = ?',
      [products.A, values.uiaa]
    );
    expect(await shown('itest-147-a')).toEqual(['t-27']);
    const norma = (await listFacets(db)).find((one) => one.id === groups.norma);
    expect(norma?.undocumentedProductCount).toBe(1);
    await editValue('t-27', { isActive: false });
    expect(await shown('itest-147-a')).toEqual([]);
    await editValue('t-27', { isActive: true });
    expect(await findProduct(db, 'itest-147-a')).toMatchObject({
      product_type: 'itest-147',
      product_type_name_es: 'Calzado',
    });
    expect(await findProduct(db, 'itest-147-b')).toMatchObject({
      product_type: null,
    });
  });

  it('T1.3: a property becomes an axis only when no product has two of its values, and says how many do', async () => {
    const both = [values.rojo, values.azul];
    await edit('B', { facetValueIds: both });
    const refused = {
      refusal: 'CAT_FACET_GROUP_MULTI_VALUE',
      productCount: 1,
    };
    await expect(editGroup('color', { role: 'variant_axis' })).resolves.toEqual(
      refused
    );
    // P1: with one of them retired it may, and then that one cannot come back.
    await editValue('azul', { isActive: false });
    await expect(
      editGroup('color', { role: 'variant_axis' })
    ).resolves.toMatchObject({ after: { role: 'variant_axis' } });
    await expect(editValue('azul', { isActive: true })).resolves.toEqual(
      refused
    );
    // The product keeps the retired one, and may let it go.
    await expect(edit('B', { facetValueIds: both })).resolves.toMatchObject({
      after: { facetValueIds: [...both].sort((a, b) => a - b) },
    });
    await edit('B', { facetValueIds: [values.rojo] });
    await expect(editValue('azul', { isActive: true })).resolves.toMatchObject({
      after: { isActive: true },
    });
  });

  it('T1.3: one that a type requires never asks for a document, nor does an axis', async () => {
    await expect(editGroup('talla', { requiresDocument: true })).resolves.toBe(
      'CAT_DOC_GROUP_CANNOT_BE_VARIANT'
    );
    await expect(
      editGroup('talla', { role: 'descriptive', requiresDocument: true })
    ).resolves.toBe('CAT_DOC_GROUP_CANNOT_BE_REQUIRED');
  });

  it('a retired type stays in its product without a name in the store, and no other takes it', async () => {
    await db.transaction((tx) =>
      updateProductType(tx, typeId, { isActive: false })
    );
    await expect(
      edit('A', { facetValueIds: [values.rojo] })
    ).resolves.toMatchObject({ after: { productTypeId: typeId } });
    await expect(edit('B', { productTypeId: typeId })).resolves.toBe(
      'CAT_REFERENCE_INVALID'
    );
    expect(await findProduct(db, 'itest-147-a')).toMatchObject({
      product_type: null,
    });
  });

  it('P2: products and properties saved at once wait in line, and none is lost', async () => {
    const rounds = [0, 1, 2, 3].flatMap((round) => [
      edit('A', {
        facetValueIds:
          round % 2 === 0
            ? [values.rojo, values['t-26']]
            : [values['t-27'], values.azul],
      }),
      edit('B', {
        facetValueIds:
          round % 2 === 0
            ? [values['t-26'], values.azul]
            : [values.rojo, values['t-27']],
      }),
      editGroup('talla', { sortOrder: round }),
      editGroup('color', { sortOrder: round }),
    ]);
    const answers = await Promise.all(rounds);
    expect(answers.every((one) => typeof one === 'object')).toBe(true);
    for (const id of [products.A, products.B]) {
      const [{ n }] = await db.query<{ n: number }>(
        'SELECT COUNT(*) AS n FROM product_facet_links WHERE product_id = ?',
        [id]
      );
      expect(Number(n)).toBe(2);
    }
  });
});

describe('migration 045, product families and the new fields of a SKU, on real SQL (FC 148 F0, T2.1)', () => {
  const PHOTO = '45'.repeat(32);
  const products: number[] = [];
  let typeId = 0;
  let colorId = 0;
  let sizeId = 0;
  let blackId = 0;
  let familyId = 0;

  const up = () => runMigrationFile(FAMILIES);
  const addedColumns = async () => {
    const [{ count }] = await db.query<{ count: number }>(
      "SELECT COUNT(*) AS count FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND (TABLE_NAME IN ('product_families', 'product_family_axes', 'product_family_categories', 'product_family_media', 'catalog_slug_redirects') OR (TABLE_NAME = 'products' AND COLUMN_NAME IN ('family_id', 'variant_key', 'barcode', 'min_stock')))"
    );
    return Number(count);
  };
  const idOf = async (sql: string, value: string) => {
    const [{ id }] = await db.query<{ id: number }>(sql, [value]);
    return Number(id);
  };
  const addFamily = async (slug: string) => {
    await db.query(
      "INSERT INTO product_families (slug, product_type_id, shipping_class_id, name_es, name_en, description_es, description_en) SELECT ?, ?, id, 'Bota 045', 'Boot 045', '', '' FROM shipping_classes WHERE slug = 'estandar'",
      [slug, typeId]
    );
    return idOf('SELECT id FROM product_families WHERE slug = ?', slug);
  };
  const join = (product: number, family: number | null, key: string | null) =>
    db.query(
      'UPDATE products SET family_id = ?, variant_key = ? WHERE id = ?',
      [family, key, product]
    );
  const addGroup = async (code: string) => {
    await db.query(
      "INSERT INTO product_facet_groups (code, name_es, name_en, role) VALUES (?, 'Eje 045', 'Axis 045', 'variant_axis')",
      [code]
    );
    return idOf('SELECT id FROM product_facet_groups WHERE code = ?', code);
  };

  beforeAll(async () => {
    await addProduct('ITEST-045-A', 'itest-045-a', 1);
    await addProduct('ITEST-045-B', 'itest-045-b', 1);
    products.push(
      await idOf('SELECT id FROM products WHERE sku = ?', 'ITEST-045-A'),
      await idOf('SELECT id FROM products WHERE sku = ?', 'ITEST-045-B')
    );
    await db.query(
      "INSERT INTO product_types (slug, name_es, name_en) VALUES ('itest-045', 'Tipo 045', 'Type 045')"
    );
    typeId = await idOf(
      'SELECT id FROM product_types WHERE slug = ?',
      'itest-045'
    );
    colorId = await addGroup('itest-045-color');
    sizeId = await addGroup('itest-045-size');
    await db.query(
      "INSERT INTO product_facet_values (group_id, code, value_es, value_en) VALUES (?, 'itest-045-black', 'Negro', 'Black')",
      [colorId]
    );
    blackId = await idOf(
      'SELECT id FROM product_facet_values WHERE code = ?',
      'itest-045-black'
    );
    await db.query(
      "INSERT INTO media_blobs (sha256, mime_type, width, height, size_bytes, media_data) VALUES (?, 'image/webp', 300, 300, 4, ?)",
      [PHOTO, Buffer.from('webp')]
    );
    familyId = await addFamily('itest-045');
  });

  afterAll(async () => {
    await dropProduct(products[0]);
    await dropProduct(products[1]);
    await db.query('DELETE FROM media_blobs WHERE sha256 = ?', [PHOTO]);
    await db.query('DELETE FROM product_facet_groups WHERE id IN (?)', [
      [colorId, sizeId],
    ]);
    await db.query('DELETE FROM product_types WHERE id = ?', [typeId]);
  });

  it('leaves what the running API writes outside any family, with the minimum of today', async () => {
    const [row] = await db.query(
      'SELECT family_id, variant_key, barcode, min_stock FROM products WHERE id = ?',
      [products[0]]
    );
    expect(row).toEqual({
      family_id: null,
      variant_key: null,
      barcode: null,
      min_stock: 5,
    });
  });

  it('asks for a family and its key together, and never repeats a variant', async () => {
    await expect(join(products[0], familyId, null)).rejects.toThrow(
      'ck_products_family_variant'
    );
    await expect(join(products[0], null, '1:2')).rejects.toThrow(
      'ck_products_family_variant'
    );
    await join(products[0], familyId, '1:2|3:4');
    await expect(join(products[1], familyId, '1:2|3:4')).rejects.toThrow(
      'uq_products_family_variant'
    );
    await join(products[1], familyId, '1:2|3:5');
    await expect(
      db.query('DELETE FROM product_families WHERE id = ?', [familyId])
    ).rejects.toThrow('fk_products_family');
    await join(products[0], null, null);
    await join(products[1], null, null);
  });

  it('keeps a barcode for one product only', async () => {
    const setBarcode = (product: number, barcode: string | null) =>
      db.query('UPDATE products SET barcode = ? WHERE id = ?', [
        barcode,
        product,
      ]);
    await setBarcode(products[0], '7501234567890');
    await expect(setBarcode(products[1], '7501234567890')).rejects.toThrow(
      'uq_products_barcode'
    );
    await setBarcode(products[0], null);
  });

  it('lets one axis at most decide the photos, and keeps the property while it is an axis', async () => {
    const addAxis = (group: number, visual: number) =>
      db.query(
        'INSERT INTO product_family_axes (family_id, group_id, is_visual_axis) VALUES (?, ?, ?)',
        [familyId, group, visual]
      );
    await addAxis(colorId, 1);
    await expect(addAxis(sizeId, 1)).rejects.toThrow(
      'uq_family_one_visual_axis'
    );
    await expect(addAxis(sizeId, 2)).rejects.toThrow(
      'ck_product_family_axes_visual'
    );
    await addAxis(sizeId, 0);
    await expect(
      db.query('DELETE FROM product_facet_groups WHERE id = ?', [sizeId])
    ).rejects.toThrow('fk_product_family_axes_group');
  });

  it('features a family in one discipline only, and only then until a day', async () => {
    const addTo = (
      discipline: string,
      featured: number,
      until: string | null
    ) =>
      db.query(
        'INSERT INTO product_family_categories (family_id, category_id, is_featured, featured_until) SELECT ?, id, ?, ? FROM categories WHERE slug = ?',
        [familyId, featured, until, discipline]
      );
    await expect(addTo('senderismo', 0, '2027-01-31')).rejects.toThrow(
      'ck_product_family_categories_until'
    );
    await expect(addTo('senderismo', 2, null)).rejects.toThrow(
      'ck_product_family_categories_featured'
    );
    await addTo('senderismo', 1, '2027-01-31');
    await expect(addTo('escalada', 1, null)).rejects.toThrow(
      'uq_family_one_featured'
    );
    await addTo('escalada', 0, null);
  });

  it('keeps photos of one color or of the whole family, and the photo while it is used', async () => {
    const addPhoto = (value: number | null, primary: number) =>
      db.query(
        'INSERT INTO product_family_media (family_id, axis_value_id, media_sha256, is_primary) VALUES (?, ?, ?, ?)',
        [familyId, value, PHOTO, primary]
      );
    await addPhoto(blackId, 1);
    await addPhoto(null, 0);
    await expect(addPhoto(null, 2)).rejects.toThrow(
      'ck_product_family_media_flags'
    );
    await expect(
      db.query('DELETE FROM media_blobs WHERE sha256 = ?', [PHOTO])
    ).rejects.toThrow('fk_product_family_media_blob');
    await expect(
      db.query('DELETE FROM product_facet_values WHERE id = ?', [blackId])
    ).rejects.toThrow('fk_product_family_media_value');
  });

  it('redirects only an address the web server can take as it is', async () => {
    const redirect = (slug: string) =>
      db.query(
        'INSERT INTO catalog_slug_redirects (old_slug, target_family_id) VALUES (?, ?)',
        [slug, familyId]
      );
    await Promise.all(
      [
        '',
        'live',
        'Itest-045',
        'itest 045',
        'itest-045\n',
        'itest-045/$1',
        'ítest-045',
      ].map((refused) =>
        expect(redirect(refused)).rejects.toThrow(
          'ck_catalog_slug_redirects_slug'
        )
      )
    );
    await redirect('itest-045-a');
    await expect(redirect('itest-045-a')).rejects.toThrow('Duplicate entry');
    await expect(addFamily('live')).rejects.toThrow('ck_product_families_slug');
    await expect(addFamily('itest-045')).rejects.toThrow(
      'uq_product_families_slug'
    );
  });

  it('runs twice without a change, and goes down and up keeping the products', async () => {
    const before = await addedColumns();
    expect(before).toBe(44);
    await up();
    expect(await addedColumns()).toBe(before);
    await runMigrationFile('045_down.sql');
    expect(await addedColumns()).toBe(0);
    await up();
    expect(await addedColumns()).toBe(before);
    const kept = await db.query(
      'SELECT id, slug FROM products WHERE id IN (?) ORDER BY id',
      [products]
    );
    expect(kept).toEqual([
      { id: products[0], slug: 'itest-045-a' },
      { id: products[1], slug: 'itest-045-b' },
    ]);
  });
});

describe('product families on real SQL (FC 148 F1, T1.1, T1.2, T1.4, T2.2)', () => {
  const MAKER = 'https://maker.example/148.pdf';
  const OTHER = 'https://maker.example/148-b.pdf';
  const STORE = 'PRUEBA_148_F1';
  const HASH = `$argon2id$v=19$m=65536,t=3,p=1$${'a'.repeat(22)}$${'b'.repeat(43)}`;
  const secrets = {
    piiKey: Buffer.alloc(32, 1),
    emailPepper: 'e'.repeat(32),
    tokenPepper: 't'.repeat(32),
  };
  const groups: Record<string, number> = {};
  const values: Record<string, number> = {};
  const orders: string[] = [];
  let typeId = 0;
  let otherTypeId = 0;
  let north = 0;
  const sender = 'f1480000-0000-4000-8000-000000000001';
  const receiver = 'f1480000-0000-4000-8000-000000000002';

  type Family = Extract<
    Awaited<ReturnType<typeof createFamily>>,
    { after: unknown }
  >['after'];
  const photo = (n: number) => `148${n}`.padEnd(64, 'f');
  const images = (...ns: number[]) =>
    ns.map((n) => ({
      sha256: photo(n),
      thumbSha256: null,
      zoomSha256: null,
      altEs: null,
      altEn: null,
    }));
  const addGroup = async (
    name: string,
    role: 'variant_axis' | 'descriptive',
    codes: string[],
    requiresDocument = false
  ) => {
    const group = await db.transaction((tx) =>
      createFacetGroup(tx, {
        code: `itest-148-${name}`,
        nameEs: name,
        nameEn: `${name} (en)`,
        isRequired: false,
        isOrdered: false,
        isFilterable: true,
        showOnLanding: false,
        sortOrder: 0,
        role,
        requiresDocument,
      })
    );
    groups[name] = saved<{ id: number }>(group).id;
    for (const code of codes) {
      const value = await db.transaction((tx) =>
        createFacetValue(tx, groups[name], {
          code,
          valueEs: code,
          valueEn: `${code} (en)`,
          sortOrder: 0,
        })
      );
      values[code] = saved<{ id: number }>(value).id;
    }
  };
  const variant = (suffix: string, color: string, size: string) => ({
    sku: `ITEST-148-${suffix}`,
    slug: `itest-148-${suffix.toLowerCase()}`,
    axisValueIds: [values[size], values[color]],
    priceMxnCents: PRICE,
    weightGrams: 900,
    lengthMm: 300,
    widthMm: 200,
    heightMm: 100,
    barcode: null as string | null,
    stock: 0,
  });
  const boot = () => ({
    slug: 'itest-148-bota',
    productTypeId: typeId,
    axes: [
      { groupId: groups.color, isVisual: true },
      { groupId: groups.talla, isVisual: false },
    ],
    nameEs: 'Bota 148',
    nameEn: 'Boot 148',
    descriptionEs: 'Cuero.',
    descriptionEn: 'Leather.',
    disciplines: ['montana', 'senderismo'],
    featuredDiscipline: 'montana',
    featuredUntil: '2027-12-31',
    brandId: null,
    shippingClass: 'estandar',
    allowsReturn: true,
  });
  const bootWith = (...variants: ReturnType<typeof variant>[]) => ({
    ...boot(),
    facetValueIds: [values.cuero, values.uiaa],
    facetEvidences: [{ valueId: values.uiaa, evidenceUrl: MAKER }],
    galleries: [
      { valueId: values.negro, images: images(1, 2) },
      { valueId: values.rojo, images: images(3) },
    ],
    variants,
  });
  const create = (input: Parameters<typeof createFamily>[1]) =>
    db.transaction((tx) => createFamily(tx, input, sender));
  const edit = (id: number, patch: Parameters<typeof updateFamily>[2]) =>
    db.transaction((tx) => updateFamily(tx, id, patch));
  const merge = (input: Parameters<typeof mergeProducts>[1]) =>
    db.transaction((tx) => mergeProducts(tx, input));
  const editProduct = async (
    id: number,
    patch: Parameters<typeof updateProduct>[2]
  ) => {
    const familyId = await familyOfProduct(db, id);
    return db.transaction((tx) => updateProduct(tx, id, patch, familyId));
  };
  const standard = async () =>
    saved<Family>(
      await create(
        bootWith(
          { ...variant('N26', 'negro', 't26'), stock: 4, barcode: '750148001' },
          variant('N27', 'negro', 't27'),
          variant('R26', 'rojo', 't26')
        )
      )
    );
  const idOf = (family: Family, suffix: string) =>
    family.variants.find((one) => one.sku === `ITEST-148-${suffix}`)
      ?.id as number;
  const countOf = async (table: 'families' | 'products') => {
    const [{ count }] = await db.query<{ count: number }>(
      table === 'families'
        ? "SELECT COUNT(*) AS count FROM product_families WHERE slug LIKE 'itest-148%'"
        : "SELECT COUNT(*) AS count FROM products WHERE sku LIKE 'ITEST-148%'"
    );
    return Number(count);
  };
  const receive = (locationId: number, productId: number, units: number) =>
    db.transaction((tx) =>
      recordManualMovement(
        tx,
        locationId,
        {
          productId,
          movementType: 'STOCK_IN',
          quantityDelta: units,
          reason: 'Conteo de la suite 148',
        },
        { userId: sender, ip: null }
      )
    );
  const actorOf = (userId: string) => ({
    userId,
    ip: null,
    reached: [WEB, north],
    now: new Date(),
  });
  /** A transfer of some units of a product from the web warehouse, on its way. */
  const send = async (productId: number, quantity: number) => {
    const asked = await db.transaction((tx) =>
      createTransfer(
        tx,
        {
          fromLocationId: WEB,
          toLocationId: north,
          reason: 'Surtir la tienda 148',
          items: [{ productId, quantity }],
        },
        actorOf(sender)
      )
    );
    if (typeof asked === 'string') throw new Error(asked);
    const sent = await db.transaction((tx) =>
      dispatchTransfer(tx, asked.id, actorOf(sender))
    );
    if (typeof sent === 'string') throw new Error(sent);
    return asked.id;
  };
  const arrive = (id: number, productId: number, quantityReceived: number) =>
    db.transaction((tx) =>
      receiveTransfer(
        tx,
        id,
        {
          items: [{ productId, quantityReceived }],
          discrepancyNote: undefined,
        },
        actorOf(receiver)
      )
    );
  /** Loose products as they are before a merge: a type, a value of each axis and a description. */
  const loose = async (
    suffix: string,
    color: string,
    size: string,
    extra: Partial<Parameters<typeof createProduct>[1]> = {}
  ) => {
    const { axisValueIds, ...own } = variant(suffix, color, size);
    const change = await db.transaction((tx) =>
      createProduct(
        tx,
        {
          ...own,
          nameEs: `Suelto ${suffix}`,
          nameEn: `Loose ${suffix}`,
          descriptionEs: 'Suelto.',
          descriptionEn: 'Loose.',
          disciplines: ['campismo'],
          featuredDiscipline: 'campismo',
          brandId: null,
          shippingClass: 'estandar',
          allowsReturn: true,
          productTypeId: typeId,
          facetValueIds: [...axisValueIds, values.cuero],
          facetEvidences: [],
          images: images(4),
          ...extra,
        },
        sender
      )
    );
    return saved<{ id: number }>(change).id;
  };

  beforeAll(async () => {
    await db.query(
      'INSERT INTO users (id, email, password_hash, full_name) VALUES ?',
      [
        [
          [sender, 'itest-148-a@example.test', HASH, 'Envía 148'],
          [receiver, 'itest-148-b@example.test', HASH, 'Recibe 148'],
        ],
      ]
    );
    const store = await db.query(
      "INSERT INTO store_locations (code, name) VALUES (?, 'Tienda 148')",
      [STORE]
    );
    north = (store as unknown as { insertId: number }).insertId;
    await addGroup('color', 'variant_axis', ['negro', 'rojo']);
    await addGroup('talla', 'variant_axis', ['t26', 't27', 't28']);
    await addGroup('material', 'descriptive', ['cuero', 'nailon']);
    await addGroup('norma', 'descriptive', ['uiaa'], true);
    for (const slug of ['itest-148', 'itest-148-b']) {
      const type = await db.transaction((tx) =>
        createProductType(tx, {
          slug,
          nameEs: slug,
          nameEn: slug,
          sortOrder: 0,
          facetGroups: [
            { groupId: groups.talla, isRequired: true, sortOrder: 0 },
          ],
        })
      );
      otherTypeId = typeId === 0 ? 0 : saved<{ id: number }>(type).id;
      typeId = typeId || saved<{ id: number }>(type).id;
    }
    await db.query(
      'INSERT INTO media_blobs (sha256, mime_type, width, height, size_bytes, media_data) VALUES ?',
      [
        [1, 2, 3, 4].map((n) => [
          photo(n),
          'image/webp',
          300,
          300,
          4,
          Buffer.from('webp'),
        ]),
      ]
    );
  });

  /** Takes away every family and product of this suite, with what moved them. */
  const clean = async () => {
    const rows = await db.query<{ id: number }>(
      "SELECT id FROM products WHERE sku LIKE 'ITEST-148%'"
    );
    const ids = [0, ...rows.map((row) => Number(row.id))];
    await db.query('DELETE FROM inventory_movements WHERE product_id IN (?)', [
      ids,
    ]);
    await db.query(
      'DELETE t FROM stock_transfers t WHERE t.to_location_id = ?',
      [north]
    );
    await db.query(
      'DELETE m FROM pos_cash_movements m JOIN pos_shifts s ON s.id = m.shift_id WHERE s.location_id = ?',
      [north]
    );
    await db.query('DELETE FROM order_items WHERE product_id IN (?)', [ids]);
    if (orders.length > 0) {
      await db.query('DELETE FROM orders WHERE order_number IN (?)', [orders]);
    }
    await db.query('DELETE FROM pos_shifts WHERE location_id = ?', [north]);
    await db.query('DELETE FROM location_stock WHERE product_id IN (?)', [ids]);
    await db.query('DELETE FROM product_categories WHERE product_id IN (?)', [
      ids,
    ]);
    await db.query('DELETE FROM product_media WHERE product_id IN (?)', [ids]);
    await db.query('DELETE FROM products WHERE id IN (?)', [ids]);
    await db.query(
      "DELETE r FROM catalog_slug_redirects r JOIN product_families f ON f.id = r.target_family_id WHERE f.slug LIKE 'itest-148%'"
    );
    await db.query(
      "DELETE fc FROM product_family_categories fc JOIN product_families f ON f.id = fc.family_id WHERE f.slug LIKE 'itest-148%'"
    );
    await db.query("DELETE FROM product_families WHERE slug LIKE 'itest-148%'");
  };
  afterEach(clean);

  afterAll(async () => {
    await db.query("DELETE FROM product_types WHERE slug LIKE 'itest-148%'");
    await db.query(
      "DELETE FROM product_facet_groups WHERE code LIKE 'itest-148-%'"
    );
    await db.query('DELETE FROM media_blobs WHERE sha256 IN (?)', [
      [1, 2, 3, 4].map(photo),
    ]);
    await db.query('DELETE FROM store_locations WHERE id = ?', [north]);
    await db.query('DELETE FROM users WHERE id IN (?)', [[sender, receiver]]);
  });

  it('is born whole: its variants with its fields, values, redirects and opening stock', async () => {
    const family = await standard();
    expect(family).toMatchObject({
      slug: 'itest-148-bota',
      discipline: 'montana',
      disciplines: ['montana', 'senderismo'],
      featuredDiscipline: 'montana',
      featuredUntil: '2027-12-31',
      isActive: true,
      facetEvidences: [{ valueId: values.uiaa, evidenceUrl: MAKER }],
      axes: [
        { groupId: groups.color, isVisual: true },
        { groupId: groups.talla, isVisual: false },
      ],
    });
    expect(family.variants[0]).toMatchObject({
      nameEs: 'Bota 148 — negro, t26',
      nameEn: 'Boot 148 — negro (en), t26 (en)',
      axisValueIds: [values.negro, values.t26],
      barcode: '750148001',
      stock: 4,
      isActive: true,
    });
    const product = await readAdminProduct(db, family.variants[2].id);
    expect(product).toMatchObject({
      familyId: family.id,
      disciplines: ['montana', 'senderismo'],
      featuredDiscipline: null,
      descriptionEs: 'Cuero.',
      productTypeId: typeId,
      facetEvidences: [{ valueId: values.uiaa, evidenceUrl: MAKER }],
    });
    expect([...(product?.facetValueIds ?? [])].sort((a, b) => a - b)).toEqual(
      [values.rojo, values.t26, values.cuero, values.uiaa].sort((a, b) => a - b)
    );
    const redirects = await db.query(
      "SELECT old_slug FROM catalog_slug_redirects WHERE old_slug LIKE 'itest-148%' ORDER BY old_slug"
    );
    expect(redirects).toEqual([
      { old_slug: 'itest-148-n26' },
      { old_slug: 'itest-148-n27' },
      { old_slug: 'itest-148-r26' },
    ]);
    const { items } = await listAdminFamilies(
      db,
      { limit: 1, cursor: null },
      '750148001'
    );
    expect(items).toEqual([family]);
    // F3: the list of products leaves the variants out when asked for the loose ones.
    const skus = async (loose: 'true' | 'false') =>
      (
        await listAdminProducts(
          db,
          { limit: 100, cursor: null },
          { q: 'ITEST-148', loose }
        )
      ).items.map((one) => one.sku);
    expect(await skus('false')).toHaveLength(3);
    expect(await skus('true')).toEqual([]);
  });

  it('T1.1: refuses the same combination twice, a missing axis and a retired value, and saves nothing', async () => {
    const rejected = (sku: string, reason: string) => ({
      refusal: 'CAT_FAMILY_MEMBER_REJECTED',
      sku: `ITEST-148-${sku}`,
      reason,
    });
    const first = variant('A', 'negro', 't26');
    const twice = await create(
      bootWith(first, variant('B', 'rojo', 't26'), {
        ...first,
        sku: 'ITEST-148-C',
        slug: 'itest-148-c',
      })
    );
    expect(twice).toEqual(rejected('C', 'key'));
    expect(
      await create(bootWith({ ...first, axisValueIds: [values.negro] }))
    ).toEqual(rejected('A', 'axis'));
    await db.transaction((tx) =>
      updateFacetValue(tx, values.t28, { isActive: false })
    );
    expect(await create(bootWith(variant('A', 'negro', 't28')))).toEqual(
      rejected('A', 'axis')
    );
    await db.transaction((tx) =>
      updateFacetValue(tx, values.t28, { isActive: true })
    );
    expect([await countOf('families'), await countOf('products')]).toEqual([
      0, 0,
    ]);
  });

  it('asks for the photos of each color, and for the values its type requires', async () => {
    const one = bootWith(variant('A', 'negro', 't26'));
    // A gallery of a color no variant has, then a color without one.
    expect(await create(one)).toBe('CAT_VALIDATION_ERROR');
    expect(await create({ ...one, galleries: [] })).toBe(
      'CAT_FAMILY_GALLERY_REQUIRED'
    );
    const [black] = one.galleries;
    expect(
      await create({
        ...one,
        galleries: [black],
        axes: [{ groupId: groups.color, isVisual: true }],
      })
    ).toBe('CAT_REQUIRED_ATTRIBUTE_MISSING');
    expect(
      await create({ ...one, galleries: [black], facetEvidences: [] })
    ).toBe('CAT_DOCUMENT_EVIDENCE_REQUIRED');
    // An axis is no description.
    expect(
      await create({
        ...one,
        galleries: [black],
        facetValueIds: [values.t27],
        facetEvidences: [],
      })
    ).toBe('CAT_VALIDATION_ERROR');
  });

  it('B4: no address is shared by a family, a product and a redirect, and a bar code is of one', async () => {
    const family = await standard();
    const again = { ...bootWith(variant('Z', 'negro', 't28')) };
    again.galleries = [again.galleries[0]];
    expect(await create(again)).toBe('CAT_CONFLICT');
    expect(await create({ ...again, slug: 'itest-148-n26' })).toBe(
      'CAT_CONFLICT'
    );
    expect(await create({ ...again, slug: 'itest-148-z' })).toBe(
      'CAT_CONFLICT'
    );
    await expect(loose('BOTA', 'negro', 't28')).rejects.toThrow('CAT_CONFLICT');
    await expect(
      editProduct(idOf(family, 'N27'), { barcode: '750148001' })
    ).rejects.toThrow('uq_products_barcode');
  });

  it('D2: measures the name of each variant in both languages before it writes', async () => {
    const family = await standard();
    expect(await edit(family.id, { nameEn: 'B'.repeat(190) })).toEqual({
      refusal: 'CAT_COMPOSITE_NAME_TOO_LONG',
      sku: 'ITEST-148-N26',
      locale: 'en',
    });
    expect(await edit(family.id, { nameEs: 'B'.repeat(200) })).toMatchObject({
      locale: 'es-MX',
    });
    // A value renamed since reaches the names when the family is saved again.
    await db.transaction((tx) =>
      updateFacetValue(tx, values.negro, { valueEs: 'negro mate' })
    );
    expect((await readAdminProduct(db, idOf(family, 'N26')))?.nameEs).toBe(
      'Bota 148 — negro, t26'
    );
    const after = saved<Family>(await edit(family.id, {}));
    expect(after.variants[0].nameEs).toBe('Bota 148 — negro mate, t26');
    await db.transaction((tx) =>
      updateFacetValue(tx, values.negro, { valueEs: 'negro' })
    );
  });

  it('copies to every variant what the family decides, and a variant changes none of it (A3, B2, D4)', async () => {
    const family = await standard();
    const after = saved<Family>(
      await edit(family.id, {
        nameEs: 'Bota nueva',
        descriptionEs: 'Otra.',
        allowsReturn: false,
        disciplines: ['senderismo', 'campismo'],
        facetValueIds: [values.nailon],
        galleries: [{ valueId: values.rojo, images: images(4, 3) }],
      })
    );
    // It no longer belongs to the discipline that featured it.
    expect(after.featuredDiscipline).toBeNull();
    expect(
      after.galleries.map((one) => one.images.map(({ sha256 }) => sha256))
    ).toEqual(
      [
        [values.negro, [photo(1), photo(2)]] as const,
        [values.rojo, [photo(4), photo(3)]] as const,
      ]
        .sort((a, b) => a[0] - b[0])
        .map(([, shown]) => shown)
    );
    const id = idOf(family, 'R26');
    expect(await readAdminProduct(db, id)).toMatchObject({
      nameEs: 'Bota nueva — rojo, t26',
      descriptionEs: 'Otra.',
      allowsReturn: false,
      disciplines: ['senderismo', 'campismo'],
    });
    for (const patch of [
      { nameEs: 'Otro' },
      { allowsReturn: true },
      { discipline: 'campismo' },
      { disciplines: ['senderismo'] },
      { featuredDiscipline: 'campismo' },
      { productTypeId: null },
      { facetValueIds: [values.rojo, values.t27, values.nailon] },
    ]) {
      expect(await editProduct(id, patch)).toBe('CAT_FAMILY_MANAGED_FIELD');
    }
    expect(
      await db.transaction((tx) => replaceGallery(tx, id, images(1)))
    ).toBe('CAT_FAMILY_MANAGED_FIELD');
    // Its own fields, and the same value of the others, are saved.
    expect(
      await editProduct(id, {
        priceMxnCents: PRICE + 100,
        barcode: '750148002',
        disciplines: ['senderismo', 'campismo'],
        allowsReturn: false,
      })
    ).toMatchObject({
      after: { priceMxnCents: PRICE + 100, barcode: '750148002' },
    });
  });

  it('keeps an axis while any family has it, retired or not, and a value while an active variant does', async () => {
    const family = await standard();
    const editGroup = (patch: Parameters<typeof updateFacetGroup>[2]) =>
      db.transaction((tx) => updateFacetGroup(tx, groups.color, patch));
    const retireValue = () =>
      db.transaction((tx) =>
        updateFacetValue(tx, values.negro, { isActive: false })
      );
    expect(await editGroup({ isActive: false })).toBe(
      'CAT_FACET_GROUP_IN_FAMILY_AXIS'
    );
    expect(await retireValue()).toEqual({
      refusal: 'CAT_FACET_VALUE_IN_FAMILY_AXIS',
      productCount: 2,
    });
    saved(
      await edit(family.id, {
        isActive: false,
        confirmRetire: { reservedUnits: 0, stockUnits: 4, inTransitUnits: 0 },
      })
    );
    expect(await editGroup({ role: 'descriptive' })).toBe(
      'CAT_FACET_GROUP_IN_FAMILY_AXIS'
    );
    // No active variant has it any more: it is retired, and then none comes back with it.
    saved(await retireValue());
    const id = idOf(family, 'N27');
    expect(await editProduct(id, { isActive: true })).toBe(
      'CAT_FAMILY_INACTIVE'
    );
    saved(await edit(family.id, { isActive: true }));
    expect(await editProduct(id, { isActive: true })).toBe(
      'CAT_FAMILY_MEMBER_REJECTED'
    );
    saved(
      await db.transaction((tx) =>
        updateFacetValue(tx, values.negro, { isActive: true })
      )
    );
    expect(await editProduct(id, { isActive: true })).toMatchObject({
      after: { isActive: true },
    });
  });

  it('T1.4: retires a variant, or the whole family, only with the counts there are now', async () => {
    const family = await standard();
    const id = idOf(family, 'N26');
    // One without units is retired without asking.
    expect(
      await editProduct(idOf(family, 'N27'), { isActive: false })
    ).toMatchObject({ after: { isActive: false } });
    await receive(WEB, idOf(family, 'R26'), 2);
    await send(id, 1);
    await db.query(
      'UPDATE location_stock SET reserved_stock = 2 WHERE location_id = ? AND product_id = ?',
      [WEB, id]
    );
    const counts = { reservedUnits: 2, stockUnits: 3, inTransitUnits: 1 };
    const ask = { refusal: 'CAT_VARIANT_RETIRE_CONFIRM_REQUIRED', ...counts };
    expect(await editProduct(id, { isActive: false })).toEqual(ask);
    for (const stale of [
      { ...counts, reservedUnits: 1 },
      { ...counts, stockUnits: 2 },
      { ...counts, inTransitUnits: 0 },
    ]) {
      expect(
        await editProduct(id, { isActive: false, confirmRetire: stale })
      ).toEqual(ask);
    }
    const all = { ...counts, stockUnits: 5 };
    expect(
      await edit(family.id, { isActive: false, confirmRetire: counts })
    ).toEqual({ ...ask, stockUnits: 5 });
    const off = saved<Family>(
      await edit(family.id, { isActive: false, confirmRetire: all })
    );
    expect(off.variants.map((one) => one.isActive)).toEqual([
      false,
      false,
      false,
    ]);
    // B3: bringing the family back brings back no variant.
    const on = saved<Family>(await edit(family.id, { isActive: true }));
    expect(on.isActive).toBe(true);
    expect(on.variants.some((one) => one.isActive)).toBe(false);
  });

  it('takes more variants, with the photos of a new color, and none while it is retired', async () => {
    const one = bootWith(variant('A', 'negro', 't26'));
    const family = saved<Family>(
      await create({ ...one, galleries: [one.galleries[0]] })
    );
    const add = (input: Parameters<typeof addVariants>[2]) =>
      db.transaction((tx) => addVariants(tx, family.id, input, sender));
    const red = { ...variant('B', 'rojo', 't26'), stock: 3 };
    expect(await add({ variants: [red], galleries: [] })).toBe(
      'CAT_FAMILY_GALLERY_REQUIRED'
    );
    expect(
      await add({ variants: [variant('D', 'negro', 't26')], galleries: [] })
    ).toMatchObject({ reason: 'key' });
    const after = saved<Family>(
      await add({ variants: [red], galleries: [one.galleries[1]] })
    );
    expect(after.variants[1]).toMatchObject({ stock: 3, isActive: true });
    expect(await readAdminProduct(db, after.variants[1].id)).toMatchObject({
      facetEvidences: [{ valueId: values.uiaa, evidenceUrl: MAKER }],
    });
    saved(
      await edit(family.id, {
        isActive: false,
        confirmRetire: { reservedUnits: 0, stockUnits: 3, inTransitUnits: 0 },
      })
    );
    expect(await add({ variants: [red], galleries: [] })).toBe(
      'CAT_FAMILY_INACTIVE'
    );
  });

  it('joins loose products without losing any, and asks when they differ (D4, D5)', async () => {
    const a = await loose('A', 'negro', 't26', { stock: 2 });
    const b = await loose('B', 'rojo', 't26');
    const input = {
      family: boot(),
      productIds: [b, a],
      galleries: [
        { valueId: values.negro, images: images(4) },
        { valueId: values.rojo, images: images(4) },
      ],
    };
    expect(await merge({ ...input, galleries: [] })).toBe(
      'CAT_FAMILY_GALLERY_REQUIRED'
    );
    const change = await merge(input);
    const family = saved<Family & { redirects: unknown[] }>(change);
    expect(
      family.variants.map((one) => [one.id, one.nameEs, one.stock])
    ).toEqual([
      [a, 'Bota 148 — negro, t26', 2],
      [b, 'Bota 148 — rojo, t26', 0],
    ]);
    expect(family.redirects).toContainEqual({
      locale: 'en',
      from: '/en/catalog/itest-148-a/',
      to: '/en/catalog/itest-148-bota/',
    });
    expect(change).toMatchObject({
      before: null,
      past: {
        family: null,
        products: [{ nameEs: 'Suelto B' }, { nameEs: 'Suelto A' }],
      },
    });
    // «Destacar aquí» of the product is gone: only the family is featured.
    expect(await readAdminProduct(db, a)).toMatchObject({
      featuredDiscipline: null,
      disciplines: ['montana', 'senderismo'],
    });

    // One more, described otherwise: someone has to choose.
    const c = await loose('C', 'rojo', 't27', {
      facetValueIds: [values.rojo, values.t27, values.nailon],
    });
    const more = { familyId: family.id, productIds: [c], galleries: [] };
    expect(await merge(more)).toBe('CAT_FAMILY_DESCRIPTION_DIFFERS');
    const joined = saved<Family>(
      await merge({ ...more, facetValueIds: [values.nailon] })
    );
    expect(joined.facetValueIds).toEqual([values.nailon]);
    expect((await readAdminProduct(db, a))?.facetValueIds).toContain(
      values.nailon
    );
    // A variant joins no other family.
    expect(await merge(more)).toBe('CAT_REFERENCE_INVALID');
  });

  it('asks which document stays when two products differ in it, and joins no other type or return', async () => {
    const described = (color: string, url: string) => ({
      facetValueIds: [values[color], values.t26, values.uiaa],
      facetEvidences: [{ valueId: values.uiaa, evidenceUrl: url }],
    });
    const a = await loose('A', 'negro', 't26', described('negro', MAKER));
    const b = await loose('B', 'rojo', 't26', described('rojo', OTHER));
    const final = await loose('F', 'negro', 't27', {
      allowsReturn: false,
      facetValueIds: [values.negro, values.t27],
    });
    const typed = await loose('T', 'negro', 't28', {
      productTypeId: otherTypeId,
      facetValueIds: [values.negro, values.t28],
    });
    const galleries = [
      { valueId: values.negro, images: images(4) },
      { valueId: values.rojo, images: images(4) },
    ];
    const input = { family: boot(), productIds: [a, b], galleries };
    expect(await merge(input)).toBe('CAT_FAMILY_DESCRIPTION_DIFFERS');
    expect(
      await merge({ ...input, productIds: [final], galleries: [galleries[0]] })
    ).toMatchObject({ sku: 'ITEST-148-F', reason: 'return' });
    expect(
      await merge({ ...input, productIds: [typed], galleries: [galleries[0]] })
    ).toMatchObject({ sku: 'ITEST-148-T', reason: 'type' });
    const family = saved<Family>(
      await merge({
        ...input,
        facetEvidences: [{ valueId: values.uiaa, evidenceUrl: OTHER }],
      })
    );
    expect(family.facetEvidences).toEqual([
      { valueId: values.uiaa, evidenceUrl: OTHER },
    ]);
  });

  it('the store reads the photos of its color, its family and its values, and the redirects while it is active', async () => {
    const family = await standard();
    const photosOf = async (slug: string) =>
      (await findProductMedia(db, slug)).map(({ sha256 }) => sha256);
    expect(await photosOf('itest-148-n27')).toEqual([photo(1), photo(2)]);
    expect(await photosOf('itest-148-r26')).toEqual([photo(3)]);
    const snapshot = () =>
      assembleCatalogSnapshot({
        db,
        rate: async () => null,
        now: () => new Date('2027-01-01T18:00:00Z'),
      });
    const shown = await snapshot();
    const product = shown.products.en.find(
      (one) => one.slug === 'itest-148-r26'
    );
    expect(product).toMatchObject({
      familySlug: 'itest-148-bota',
      familyName: 'Boot 148',
      variantValues: [{ valueCode: 'rojo' }, { valueCode: 't26' }],
    });
    expect(
      shown.families?.en.find((one) => one.slug === 'itest-148-bota')
    ).toMatchObject({
      featuredDiscipline: 'montana',
      axes: [{ isVisual: true }, { isVisual: false }],
      variants: ['itest-148-n26', 'itest-148-n27', 'itest-148-r26'],
    });
    expect(shown.redirects).toContainEqual({
      from: 'itest-148-n26',
      to: 'itest-148-bota',
    });
    const text = JSON.stringify(shown);
    for (const secret of [MAKER, '750148001', 'barcode', 'min_stock']) {
      expect(text).not.toContain(secret);
    }
    saved(
      await edit(family.id, {
        isActive: false,
        confirmRetire: { reservedUnits: 0, stockUnits: 4, inTransitUnits: 0 },
      })
    );
    const gone = await snapshot();
    expect(gone.redirects ?? []).not.toContainEqual({
      from: 'itest-148-n26',
      to: 'itest-148-bota',
    });
  });

  it('gives every variant the reviews of its family, each with what was bought, and the values in use (F2, T2.3)', async () => {
    const family = await standard();
    const review = (suffix: string, rating: number, status = 'PUBLISHED') =>
      db.query(
        "INSERT INTO product_reviews (product_id, rating, title, body, display_name, locale, status) VALUES (?, ?, 'Buena', 'Cumple', 'Ana P.', 'es-MX', ?)",
        [idOf(family, suffix), rating, status]
      );
    await review('N26', 5);
    await review('R26', 2);
    await review('R26', 1, 'PENDING');
    const query = { limit: 10, cursor: null, rating: null };
    const ofFamily = await publishedReviews(db, 'itest-148-bota', query);
    expect(ofFamily?.summary).toMatchObject({
      averageRating: 3.5,
      reviewCount: 2,
    });
    expect(ofFamily?.items.map(({ variant: bought }) => bought)).toEqual([
      { 'es-MX': 'rojo, t26', en: 'rojo (en), t26 (en)' },
      { 'es-MX': 'negro, t26', en: 'negro (en), t26 (en)' },
    ]);
    // The same from any of its variants, also one nobody reviewed.
    expect(await publishedReviews(db, 'itest-148-n27', query)).toEqual(
      ofFamily
    );
    expect(
      (await publishedReviews(db, 'itest-148-bota', { ...query, rating: 2 }))
        ?.items
    ).toHaveLength(1);

    const live = await listLiveCatalog(db, new Date());
    const stars = live.rows
      .filter(({ slug }) => slug.startsWith('itest-148-'))
      .map((row) => [Number(row.rating_sum), Number(row.rating_count)]);
    expect(stars).toEqual([
      [7, 2],
      [7, 2],
      [7, 2],
    ]);

    const shown = await assembleCatalogSnapshot({
      db,
      rate: async () => null,
      now: () => new Date('2027-01-01T18:00:00Z'),
    });
    expect(
      shown.families?.en
        .find(({ slug }) => slug === 'itest-148-bota')
        ?.axes.map((axis) => axis.values)
    ).toEqual([
      [
        { valueCode: 'negro', valueName: 'negro (en)' },
        { valueCode: 'rojo', valueName: 'rojo (en)' },
      ],
      [
        { valueCode: 't26', valueName: 't26 (en)' },
        { valueCode: 't27', valueName: 't27 (en)' },
      ],
    ]);
    expect(
      shown.products.en.find(({ slug }) => slug === 'itest-148-n27')
        ?.reviewSummary
    ).toMatchObject({ averageRating: 3.5, reviewCount: 2 });
  });

  it('retires, sells, receives and takes a transfer at once: none fails, and the counts are never stale (T2.5)', async () => {
    const till = {
      userId: sender,
      roles: ['owner'],
      supervisor: true,
      ip: null,
    };
    const family = await standard();
    const id = idOf(family, 'N26');
    await receive(WEB, id, 30);
    await receive(north, id, 20);
    await db.transaction((tx) => openShift(tx, north, 1_000_000, till));
    const sell = async () => {
      const sale = await db.transaction((tx) =>
        sellAtCounter(
          tx,
          {
            items: [{ sku: 'ITEST-148-N26', quantity: 1 }],
            payment: { method: 'POS_CASH', tenderedMxnCents: 100_000_000 },
          },
          {
            locationId: north,
            actor: till,
            secrets,
            mode: 'sandbox',
            now: new Date(),
          }
        )
      );
      if (typeof sale !== 'string') orders.push(sale.orderNumber);
      return sale;
    };
    const transfers = [await send(id, 1), await send(id, 2), await send(id, 3)];
    // Every attempt carries counts that were true before the others moved the units.
    const shown = { reservedUnits: 0, stockUnits: 48, inTransitUnits: 6 };
    const outcomes = await Promise.all([
      edit(family.id, { isActive: false, confirmRetire: shown }),
      sell(),
      arrive(transfers[0], id, 1),
      editProduct(id, { isActive: false, confirmRetire: shown }),
      receive(WEB, id, 5),
      arrive(transfers[1], id, 2),
      sell(),
      arrive(transfers[2], id, 3),
    ]);
    expect(outcomes).toHaveLength(8);
    const [row] = await db.query<{ units: string; active: number }>(
      'SELECT SUM(ls.stock) AS units, MAX(p.is_active) AS active FROM location_stock ls JOIN products p ON p.id = ls.product_id WHERE p.id = ?',
      [id]
    );
    const sold = [outcomes[1], outcomes[6]].filter(
      (sale) => typeof sale === 'object'
    ).length;
    // 48 on the shelves, 6 on their way, 5 received, less what was sold.
    expect(Number(row.units)).toBe(59 - sold);
    // A retirement that went through found those very counts: it came before every other move.
    const now = {
      reservedUnits: 0,
      stockUnits: Number(row.units),
      inTransitUnits: 0,
    };
    if (Number(row.active) === 1) {
      expect(
        await editProduct(id, { isActive: false, confirmRetire: shown })
      ).toEqual({ refusal: 'CAT_VARIANT_RETIRE_CONFIRM_REQUIRED', ...now });
      saved(await editProduct(id, { isActive: false, confirmRetire: now }));
    }
  });

  /** The units of each variant on the shelves of a store, and what its movements add up to. */
  const shelvesOf = async (locationId: number, ids: readonly number[]) => {
    const rows = await db.query<{ stock: number; moved: string }>(
      'SELECT ls.stock, (SELECT SUM(m.quantity_delta) FROM inventory_movements m WHERE m.location_id = ls.location_id AND m.product_id = ls.product_id) AS moved FROM location_stock ls WHERE ls.location_id = ? AND ls.product_id IN (?) ORDER BY ls.product_id',
      [locationId, ids]
    );
    for (const row of rows) expect(Number(row.moved)).toBe(Number(row.stock));
    return rows.map((row) => Number(row.stock));
  };
  const receiveGrid = (locationId: number, rows: readonly [number, number][]) =>
    db.transaction((tx) =>
      receiveStockBatch(
        tx,
        locationId,
        {
          items: rows.map(([productId, quantityDelta]) => ({
            productId,
            quantityDelta,
          })),
          reason: 'Factura de la suite 148',
        },
        { userId: sender, ip: null, now: new Date() }
      )
    );

  it('T1.5: receives a whole grid in a store that never had it, or nothing of it (F4, T2.6)', async () => {
    const family = await standard();
    const ids = family.variants.map(({ id }) => id).sort((a, b) => a - b);
    const [first, second, third] = ids;
    await expect(
      receiveGrid(north, [
        [third, 7],
        [first, 5],
        [second, 6],
      ])
    ).resolves.toMatchObject({
      items: [
        { productId: third, stockBefore: 0, stockAfter: 7 },
        { productId: first, stockAfter: 5 },
        { productId: second, stockAfter: 6 },
      ],
    });
    expect(await shelvesOf(north, ids)).toEqual([5, 6, 7]);
    await expect(
      receiveGrid(north, [
        [first, 1],
        [second, 999_995],
      ])
    ).resolves.toBe('INV_STOCK_CAP_EXCEEDED');
    await expect(
      receiveGrid(north, [
        [first, 1],
        [4_000_000_000, 1],
      ])
    ).resolves.toBe('INV_PRODUCT_NOT_FOUND');
    expect(await shelvesOf(north, ids)).toEqual([5, 6, 7]);
  });

  it('receives two grids, one product, a retirement and a transfer at once: none is lost nor waits for ever (F4, T2.5, T2.6)', async () => {
    const family = await standard();
    const ids = family.variants.map(({ id }) => id).sort((a, b) => a - b);
    const [first, second, third] = ids;
    await receive(WEB, first, 10);
    const before = (await shelvesOf(WEB, [first]))[0];
    const transfer = await send(first, 3);
    const outcomes = await Promise.all([
      receiveGrid(north, [
        [first, 1],
        [second, 1],
        [third, 1],
      ]),
      receiveGrid(north, [
        [third, 10],
        [second, 10],
        [first, 10],
      ]),
      receive(north, second, 100),
      arrive(transfer, first, 3),
      edit(family.id, {
        isActive: false,
        confirmRetire: { reservedUnits: 0, stockUnits: 1, inTransitUnits: 3 },
      }),
      receiveGrid(WEB, [
        [second, 2],
        [first, 2],
      ]),
    ]);
    expect(outcomes.filter((one) => typeof one === 'string')).toEqual([]);
    expect(await shelvesOf(north, ids)).toEqual([14, 111, 11]);
    expect(await shelvesOf(WEB, [first])).toEqual([before - 3 + 2]);
  });

  it('finds a variant by the name of its family or its bar code, with the whole family beside it (F4)', async () => {
    const family = await standard();
    const id = idOf(family, 'N26');
    await receive(north, id, 9);
    const find = async (q: string, lowStockOnly = false) =>
      (
        await listStock(db, {
          locationIds: [WEB, north],
          q,
          lowStockOnly,
          limit: 100,
          cursor: null,
        })
      ).items;
    expect(await find('Boot 148')).toHaveLength(6);
    const scanned = await find('750148001');
    expect(scanned).toHaveLength(2);
    expect(scanned[0]).toMatchObject({
      sku: 'ITEST-148-N26',
      barcode: '750148001',
      family: { id: family.id, nameEs: 'Bota 148', nameEn: 'Boot 148' },
      values: [
        { axisId: groups.color, valueId: values.negro, valueEs: 'negro' },
        { axisId: groups.talla, valueId: values.t26, valueEs: 't26' },
      ],
      // 4 in the web warehouse and 9 in the other: only the second is not low.
      familyStock: { variants: 3, stock: 13, reservedStock: 0, low: 5 },
    });
    // The filter leaves rows out, never units of the total.
    const [low] = await find('750148001', true);
    expect(low.familyStock).toMatchObject({ stock: 13 });

    const till = await posProducts(db, north, 'bota 148', true);
    expect(till.items.map(({ sku }) => sku)).toEqual([
      'ITEST-148-N26',
      'ITEST-148-N27',
      'ITEST-148-R26',
    ]);
    expect(till.items[0]).toMatchObject({
      available: 9,
      barcode: '750148001',
      family: { id: family.id },
      values: [{ valueEs: 'negro' }, { valueEs: 't26' }],
    });
    const [code] = (await posProducts(db, north, '750148001')).items;
    expect(code).not.toHaveProperty('family');
    expect(code).not.toHaveProperty('barcode');
  });

  it('waits for a transfer being received, and then counts what it left', async () => {
    const family = await standard();
    const id = idOf(family, 'N26');
    const transfer = await send(id, 3);
    const shown = { reservedUnits: 0, stockUnits: 1, inTransitUnits: 3 };
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let holding = () => {};
    const held = new Promise<void>((resolve) => {
      holding = resolve;
    });
    const arrival = db.transaction(async (tx) => {
      const view = await receiveTransfer(
        tx,
        transfer,
        {
          items: [{ productId: id, quantityReceived: 3 }],
          discrepancyNote: undefined,
        },
        actorOf(receiver)
      );
      holding();
      await gate;
      return view;
    });
    await held;
    const retirement = editProduct(id, {
      isActive: false,
      confirmRetire: shown,
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();
    expect(await arrival).toMatchObject({ status: 'RECEIVED' });
    expect(await retirement).toEqual({
      refusal: 'CAT_VARIANT_RETIRE_CONFIRM_REQUIRED',
      reservedUnits: 0,
      stockUnits: 4,
      inTransitUnits: 0,
    });
  });
});

describe('what waits to be published, on real SQL (publishStatus.ts, FC 116 T2.3)', () => {
  let caseMinute = 0;

  /** A row of the trail saved at `utc` (whole seconds), in the database's own zone as MariaDB saves it. */
  async function savedAt(
    entityType: string,
    utc: string,
    after: object | null = null,
    before: object | null = null
  ) {
    await db.query(
      "INSERT INTO audit_log (user_id, action, entity_type, entity_id, before_state, after_state, ip_address, created_at) VALUES (NULL, 'itest', ?, 'itest-116', ?, ?, NULL, TIMESTAMPADD(SECOND, TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP, CURRENT_TIMESTAMP), ?))",
      [
        entityType,
        before === null ? null : JSON.stringify(before),
        after === null ? null : JSON.stringify(after),
        utc,
      ]
    );
  }

  afterAll(async () => {
    await db.query("DELETE FROM audit_log WHERE entity_id = 'itest-116'");
  });

  it('counts the changes since the catalog was read, the second of the read included, and no other entity', async () => {
    // Far ahead of every other row of the trail, so only these count.
    await savedAt('publish', '2099-01-01 00:00:05', {
      workflow: 'deploy.yml',
      ref: 'main',
      requestedAt: '2099-01-01T00:00:05.120Z',
      snapshotCapturedAt: '2099-01-01T00:00:03.900Z',
    });
    await savedAt('brands', '2099-01-01 00:00:02');
    await savedAt('products', '2099-01-01 00:00:03');
    await savedAt('facet_values', '2099-01-01 00:00:04');
    await savedAt('product_types', '2099-01-01 00:00:04');
    await savedAt('facet_groups', '2099-01-01 00:01:00');
    await savedAt('orders', '2099-01-01 00:02:00');
    const status = await createPublishStatus({
      db,
      port: null,
      now: () => new Date('2099-01-02T00:01:00.000Z'),
    }).read();
    expect(status).toMatchObject({
      state: 'unavailable',
      pendingCount: 4,
      oldestPendingAt: '2099-01-01T00:00:03Z',
      staleReminder: true,
    });
  });

  it('counts from the request of a publication that could not read the catalog', async () => {
    await savedAt('publish', '2099-01-01 00:03:00', {
      workflow: 'deploy.yml',
      ref: 'main',
      requestedAt: '2099-01-01T00:01:00.500Z',
      snapshotCapturedAt: null,
    });
    const status = await createPublishStatus({
      db,
      port: null,
      now: () => new Date('2099-01-01T00:05:00.000Z'),
    }).read();
    expect(status).toMatchObject({
      pendingCount: 1,
      oldestPendingAt: '2099-01-01T00:01:00Z',
      staleReminder: false,
    });
  });

  it('takes the newest read a published run already found, and never a request that read nothing', async () => {
    const DEPLOY = '🚀 Deployment to Hostinger';
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(input);
      if (url.pathname.endsWith('/deploy.yml/runs'))
        return Response.json({
          workflow_runs: [
            {
              id: 1,
              event: 'workflow_dispatch',
              status: 'completed',
              conclusion: 'success',
              run_attempt: 1,
              created_at: '2099-01-01T00:04:00Z',
              run_started_at: '2099-01-01T00:04:00Z',
              updated_at: '2099-01-01T00:08:00Z',
            },
          ],
        });
      if (url.pathname.endsWith('/jobs'))
        return Response.json({
          jobs: [
            {
              name: DEPLOY,
              conclusion: 'success',
              completed_at: '2099-01-01T00:07:00Z',
            },
          ],
        });
      if (url.pathname.endsWith('/commits'))
        return Response.json([
          {
            sha: 'c'.repeat(40),
            commit: { committer: { date: '2098-12-31T00:00:00Z' } },
          },
        ]);
      return Response.json({ publishedAt: '2098-12-31T00:00:00Z' });
    });
    try {
      const status = await createPublishStatus({
        db,
        port: {
          token: async () => 'ghs_x',
          repository: 'o/r',
          syncSnapshot: null,
        },
        now: () => new Date('2099-01-01T00:10:00.000Z'),
      }).read();
      // 00:00:03.900 of the first request; the second one holds null and proves nothing.
      expect(status).toMatchObject({
        state: 'pending',
        pendingCount: 4,
        lastPublishedAt: '2099-01-01T00:07:00Z',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  const ACTIVE = { sku: 'ITEST-132', isActive: true };
  const RETIRED = { sku: 'ITEST-132', isActive: false };

  // FC 132 T1.1, its eight rows in order, and then what else the trail may hold.
  it.each([
    ['a brand, retired before and after', 'brands', RETIRED, RETIRED, 1],
    ['a property activated', 'facet_groups', RETIRED, ACTIVE, 1],
    ['a value of a property retired', 'facet_values', ACTIVE, RETIRED, 1],
    ['a brand, active before and after', 'brands', ACTIVE, ACTIVE, 1],
    ['a retired product edited', 'products', RETIRED, RETIRED, 0],
    ['a product reactivated', 'products', RETIRED, ACTIVE, 1],
    ['a product retired', 'products', ACTIVE, RETIRED, 1],
    ['an active product edited', 'products', ACTIVE, ACTIVE, 1],
    ['a product created retired', 'products', null, RETIRED, 0],
    ['a product created active', 'products', null, ACTIVE, 1],
    [
      'an entry that does not say it',
      'products',
      { sku: 'X' },
      { sku: 'X' },
      1,
    ],
  ] as const)(
    'counts %s as T1.1 says (FC 132)',
    async (_case, entityType, before, after, pendingCount) => {
      caseMinute += 1;
      const minute = `00:${String(caseMinute).padStart(2, '0')}`;
      // Each case has its own minute after the last publication, so only its change is read.
      await savedAt('publish', `2099-02-01 ${minute}:00`, {
        requestedAt: `2099-02-01T${minute}:00.000Z`,
        snapshotCapturedAt: `2099-02-01T${minute}:00.000Z`,
      });
      await savedAt(entityType, `2099-02-01 ${minute}:30`, after, before);
      const status = await createPublishStatus({
        db,
        port: null,
        now: () => new Date('2099-02-03T00:00:00.000Z'),
      }).read();
      expect(status).toMatchObject({
        pendingCount,
        oldestPendingAt: pendingCount === 0 ? null : `2099-02-01T${minute}:30Z`,
        staleReminder: pendingCount > 0,
      });
    }
  );
});

describe('the stores on real SQL (migration 039, locations.ts, FC 127 F0)', () => {
  const actor = { userId: '', ip: '127.0.0.1' };
  const CODE = 'PRUEBA_127';

  beforeAll(async () => {
    const [user] = await db.query<{ id: string }>(
      'SELECT id FROM users ORDER BY created_at LIMIT 1'
    );
    actor.userId = user.id;
  });

  afterAll(async () => {
    await db.query(
      'UPDATE store_locations SET is_web_fulfillment = 0 WHERE code = ?',
      [CODE]
    );
    await db.query(
      "UPDATE store_locations SET is_web_fulfillment = 1 WHERE code = 'TIENDA_1'"
    );
    await db.query(
      'DELETE ul FROM user_locations ul JOIN store_locations l ON l.id = ul.location_id WHERE l.code = ?',
      [CODE]
    );
    await db.query('DELETE FROM store_locations WHERE code = ?', [CODE]);
  });

  it('is born with one web warehouse, and the database refuses a second one or a switched-off one', async () => {
    const stores = await listLocations(db, {
      userId: actor.userId,
      roles: ['owner'],
    });
    expect(stores.filter((store) => store.isWebFulfillment)).toEqual([
      expect.objectContaining({ code: 'TIENDA_1', isActive: true }),
    ]);
    await expect(
      db.query(
        "INSERT INTO store_locations (code, name, is_web_fulfillment) VALUES ('OTRA_WEB', 'Otra', 1)"
      )
    ).rejects.toThrow('uq_store_locations_single_web');
    await expect(
      db.query(
        "UPDATE store_locations SET is_active = 0 WHERE code = 'TIENDA_1'"
      )
    ).rejects.toThrow('ck_store_locations_flags');
  });

  it('creates a store inactive, gives it to a person once active, moves the web mark and never leaves none', async () => {
    const created = await db.transaction((tx) =>
      createLocation(tx, { code: CODE, name: 'Prueba' }, actor)
    );
    if (typeof created === 'string') throw new Error(created);
    expect(created).toMatchObject({ isActive: false, isWebFulfillment: false });
    const change = (id: number, body: Parameters<typeof updateLocation>[2]) =>
      db.transaction((tx) => updateLocation(tx, id, body, actor));
    const named = async () =>
      (await listActiveLocationDirectory(db)).filter(
        (store) => store.id === created.id
      );
    await expect(namesUnknownLocation(db, [created.id])).resolves.toBe(true);
    await expect(named()).resolves.toEqual([]);

    // FC 131 F1: the panel switches it on, and the directory names it from then on.
    await expect(change(created.id, { isActive: true })).resolves.toMatchObject(
      { isActive: true, isWebFulfillment: false }
    );
    await expect(namesUnknownLocation(db, [created.id])).resolves.toBe(false);
    await expect(named()).resolves.toEqual([
      { id: created.id, code: CODE, name: 'Prueba' },
    ]);
    await db.transaction((tx) =>
      replaceUserLocations(tx, actor.userId, [created.id])
    );
    const mine = await listLocations(db, {
      userId: actor.userId,
      roles: ['staff_orders'],
    });
    expect(mine.map((store) => store.id)).toEqual([created.id]);

    await expect(
      change(created.id, { isWebFulfillment: true })
    ).resolves.toMatchObject({ isWebFulfillment: true });
    const marked = await db.query<{ code: string }>(
      'SELECT code FROM store_locations WHERE is_web_fulfillment = 1'
    );
    expect(marked).toEqual([{ code: CODE }]);
    await expect(change(created.id, { isActive: false })).resolves.toBe(
      'WEB_FULFILLMENT_LOCATION_REQUIRED'
    );
  });

  it('never reserves more than a store has', async () => {
    await expect(
      db.query(
        'INSERT INTO location_stock (location_id, product_id, stock, reserved_stock) SELECT l.id, MIN(p.id), 1, 2 FROM store_locations l JOIN products p WHERE l.is_web_fulfillment = 1 GROUP BY l.id ON DUPLICATE KEY UPDATE stock = 1, reserved_stock = 2'
      )
    ).rejects.toThrow('ck_location_stock_reserved');
  });
});

describe('two stores with their own stock and till, on real SQL (FC 127 F1, T2.3 to T2.6)', () => {
  const secrets = {
    piiKey: Buffer.alloc(32, 1),
    emailPepper: 'e'.repeat(32),
    tokenPepper: 't'.repeat(32),
  };
  const CODE = 'PRUEBA_127_F1';
  const SKUS = ['ITEST-127A', 'ITEST-127B'] as const;
  let north = 0;
  let cashier = '';
  const ids: number[] = [];
  const orders: string[] = [];
  const actor = () => ({
    userId: cashier,
    roles: ['owner'],
    supervisor: true,
    ip: null,
  });

  /** The units of the first product: those of the web warehouse and those of the other store. */
  const units = async (sku: string = SKUS[0]) => [
    await stockOf(sku),
    await stockOf(sku, north),
  ];
  const sell = async (locationId: number, skus: readonly string[]) => {
    const sale = await db.transaction((tx) =>
      sellAtCounter(
        tx,
        {
          items: skus.map((sku) => ({ sku, quantity: 1 })),
          payment: { method: 'POS_CASH', tenderedMxnCents: 100_000_000 },
        },
        {
          locationId,
          actor: actor(),
          secrets,
          mode: 'sandbox',
          now: new Date(),
        }
      )
    );
    if (typeof sale !== 'string') orders.push(sale.orderNumber);
    return sale;
  };
  const buy = async (skus: readonly string[]) => {
    const outcome = await createCheckout(
      deps(),
      {
        ...body(skus[0], 1, PRICE * skus.length + 15_000),
        items: skus.map((sku) => ({ sku, quantity: 1 })),
      },
      'es-MX'
    );
    if (outcome.ok) orders.push(outcome.session.orderNumber);
    return outcome.ok ? 'OK' : outcome.code;
  };
  const askBack = (orderNumber: string, counterLocationId: number) =>
    db.transaction((tx) =>
      requestReturn(
        tx,
        {
          orderNumber,
          userId: cashier,
          request: {
            items: [{ sku: SKUS[0], quantity: 1 }],
            reason: 'DEFECT',
          },
          now: new Date(),
          counterLocationId,
        },
        { userId: cashier, ip: null }
      )
    );
  const receive = (locationId: number, productId: number, delta: number) =>
    db.transaction((tx) =>
      recordManualMovement(
        tx,
        locationId,
        {
          productId,
          movementType: delta > 0 ? 'STOCK_IN' : 'SHRINKAGE',
          quantityDelta: delta,
          reason: 'Conteo de la suite 127',
        },
        { userId: cashier, ip: null }
      )
    );

  beforeAll(async () => {
    cashier = await anyUserId();
    const store = await db.query(
      "INSERT INTO store_locations (code, name) VALUES (?, 'Tienda de prueba')",
      [CODE]
    );
    north = (store as unknown as { insertId: number }).insertId;
    await addProduct(SKUS[0], 'itest-127a', 0);
    await addProduct(SKUS[1], 'itest-127b', 0);
    const rows = await db.query<{ id: number }>(
      'SELECT id FROM products WHERE sku IN (?) ORDER BY sku',
      [[...SKUS]]
    );
    ids.push(...rows.map((row) => row.id));
  });

  afterAll(async () => {
    await db.query(
      'DELETE m FROM pos_cash_movements m JOIN pos_shifts s ON s.id = m.shift_id WHERE s.location_id = ? OR s.status = ?',
      [north, 'OPEN']
    );
    await db.query('DELETE FROM inventory_movements WHERE product_id IN (?)', [
      ids,
    ]);
    await db.query(
      'DELETE ri FROM order_return_items ri JOIN order_items i ON i.id = ri.order_item_id WHERE i.product_id IN (?)',
      [ids]
    );
    await db.query(
      'DELETE r FROM order_returns r JOIN orders o ON o.id = r.order_id WHERE o.order_number IN (?)',
      [orders]
    );
    await db.query(
      "DELETE FROM payment_events WHERE event_id LIKE 'evt_127_%'"
    );
    await db.query('DELETE FROM order_items WHERE product_id IN (?)', [ids]);
    await db.query('DELETE FROM orders WHERE order_number IN (?)', [orders]);
    await db.query(
      'DELETE FROM pos_shifts WHERE location_id = ? OR status = ?',
      [north, 'OPEN']
    );
    for (const id of ids) await dropProduct(id);
    await db.query('DELETE FROM store_locations WHERE id = ?', [north]);
  });

  it('receives in one store what the web never sees, and the web refuses to sell it', async () => {
    await expect(receive(north, ids[0], 3)).resolves.toMatchObject({
      stockBefore: 0,
      stockAfter: 3,
    });
    expect(await units()).toEqual([
      { stock: 0, reserved: 0 },
      { stock: 3, reserved: 0 },
    ]);
    expect(Number((await findProduct(db, 'itest-127a'))?.stock)).toBe(0);
    expect(await buy([SKUS[0]])).toBe('EMPTY_OR_UNAVAILABLE_CART');
    const list = async (locationIds: number[]) =>
      (
        await listStock(db, {
          locationIds,
          q: SKUS[0],
          lowStockOnly: false,
          limit: 50,
          cursor: null,
        })
      ).items.map((row) => [row.locationId, row.stock]);
    expect(await list([north])).toEqual([[north, 3]]);
    expect(await list([WEB, north])).toEqual([
      [WEB, 0],
      [north, 3],
    ]);
  });

  it('keeps a till open in each store at once, sells from its own stock and pays back there', async () => {
    const open = (locationId: number) =>
      db.transaction((tx) => openShift(tx, locationId, 1_000_000, actor()));
    const opened = await Promise.all([open(WEB), open(north), open(north)]);
    expect(opened.filter((shift) => typeof shift === 'string')).toEqual([
      'POS_SHIFT_ALREADY_OPEN',
    ]);
    // The first store has none of it, however many the other has.
    expect(await sell(WEB, [SKUS[0]])).toBe('INSUFFICIENT_STOCK_REJECT');
    const sale = await sell(north, [SKUS[0]]);
    if (typeof sale === 'string') throw new Error(sale);
    expect(await units()).toEqual([
      { stock: 0, reserved: 0 },
      { stock: 2, reserved: 0 },
    ]);
    const asked = await askBack(sale.orderNumber, north);
    if (typeof asked === 'string') throw new Error(asked);
    await db.transaction((tx) =>
      prepareReturn(
        tx,
        asked.id,
        {
          refundMxnCents: sale.totalMxnCents,
          restock: true,
          processorRefundedCents: 0,
        },
        { userId: cashier, ip: null },
        new Date()
      )
    );
    const [, second] = await db.query<{ id: string }>(
      'SELECT id FROM users ORDER BY created_at LIMIT 2'
    );
    const done = await confirmReturn(
      { db, processors: {}, now: () => new Date() },
      asked.id,
      {
        userId: second.id,
        canConfirm: true,
        manualReference: null,
        refundMethod: 'CASH',
      },
      null
    );
    expect(done.status).toBe(200);
    expect(await units()).toEqual([
      { stock: 0, reserved: 0 },
      { stock: 3, reserved: 0 },
    ]);
    const paid = await db.query<{ location_id: number }>(
      'SELECT s.location_id FROM pos_cash_movements m JOIN pos_shifts s ON s.id = m.shift_id WHERE m.return_id = ?',
      [asked.id]
    );
    expect(paid).toEqual([{ location_id: north }]);
  });

  it('sells the last unit once when buyers and the counter go for it together', async () => {
    await receive(WEB, ids[0], 1);
    const outcomes = await Promise.all([
      buy([SKUS[0]]),
      sell(WEB, [SKUS[0]]),
      buy([SKUS[0]]),
      sell(WEB, [SKUS[0]]),
    ]);
    const sold = outcomes.filter(
      (one) => one === 'OK' || typeof one !== 'string'
    );
    expect(sold).toHaveLength(1);
    const [web, other] = await units();
    expect(web.stock - web.reserved).toBe(0);
    expect(other).toEqual({ stock: 3, reserved: 0 });
  });

  /** Stripe confirms the payment of an order, as its webhook does. */
  const pay = async (orderNumber: string) =>
    (
      await receiveWebhook(
        {
          db,
          processors: {
            STRIPE: processor({
              verifyWebhook: () => ({
                eventId: `evt_127_${orderNumber}`,
                type: 'checkout.session.completed',
                resourceId: `cs_127_${orderNumber}`,
              }),
              fetchPayment: async () => ({
                paid: true,
                amountMxnCents: PRICE * 2 + 15_000,
                currency: 'MXN',
                orderNumber,
                processorStatus: 'paid',
              }),
            }),
          },
          payments,
          now: () => NOW,
        },
        'STRIPE',
        { rawBody: Buffer.from('{}'), headers: {}, query: {} }
      )
    ).code;

  it('never deadlocks when every way of moving the stock crosses, and every ledger still adds up', async () => {
    for (const id of ids) {
      await receive(WEB, id, 40);
      await receive(north, id, 40);
    }
    const [there, back] = [[...SKUS], [...SKUS].reverse()];
    for (let round = 0; round < 4; round += 1) {
      // Orders already placed, for the payments and the cancellations of the round.
      const from = orders.length;
      for (const skus of [there, back, there, back]) {
        expect(await buy(skus)).toBe('OK');
      }
      const [paid, alsoPaid, left, alsoLeft] = orders.slice(from);
      const settled = await Promise.allSettled([
        buy(there),
        sell(WEB, back),
        pay(paid),
        receive(WEB, ids[0], 1),
        sell(north, there),
        pay(alsoPaid),
        ...[left, alsoLeft].map((number) =>
          db.transaction((tx) =>
            cancelBuyerOrder(tx, number, { userId: cashier, ip: null })
          )
        ),
        buy(back),
        sell(WEB, there),
        receive(north, ids[1], -1),
        receive(WEB, ids[1], 2),
        sell(north, back),
      ]);
      expect(
        settled.flatMap((one) =>
          one.status === 'rejected' ? [(one.reason as Error).message] : []
        )
      ).toEqual([]);
    }
    // Every pending order expires at once, giving its reservation back while the counter sells.
    await Promise.all([
      expireOverdueOrders(db, new Date(Date.now() + 365 * 24 * 60 * MINUTE)),
      sell(WEB, back),
      sell(north, there),
    ]);
    const ledger = await db.query<{ stock: number; total: string }>(
      'SELECT ls.stock, ls.reserved_stock, (SELECT IFNULL(SUM(m.quantity_delta), 0) FROM inventory_movements m WHERE m.location_id = ls.location_id AND m.product_id = ls.product_id) AS total FROM location_stock ls WHERE ls.product_id IN (?)',
      [ids]
    );
    expect(ledger).toHaveLength(4);
    for (const row of ledger) {
      expect(row).toMatchObject({
        stock: Number(row.total),
        reserved_stock: 0,
      });
    }
  });
});

describe('transfers and returns between any two stores, on real SQL (migration 042, FC 131 F0)', () => {
  const secrets = {
    piiKey: Buffer.alloc(32, 1),
    emailPepper: 'e'.repeat(32),
    tokenPepper: 't'.repeat(32),
  };
  const SKUS = ['ITEST-131A', 'ITEST-131B'] as const;
  /** Who asks, sends or sells, and who receives or confirms. */
  const SENDER = 'f1310000-0000-4000-8000-000000000001';
  const RECEIVER = 'f1310000-0000-4000-8000-000000000002';
  let north = 0;
  const ids: number[] = [];
  const orders: string[] = [];

  const actorOf = (userId: string, ...reached: number[]) => ({
    userId,
    ip: null,
    reached,
    now: new Date(),
  });
  const everywhere = (userId: string) => actorOf(userId, WEB, north);
  /** The view of a step that had to happen; any refusal fails the test with its code. */
  const done = <T>(outcome: T | string): T => {
    if (typeof outcome === 'string') throw new Error(outcome);
    return outcome;
  };
  const ask = async (
    from: number,
    to: number,
    items: { productId: number; quantity: number }[]
  ) =>
    done(
      await db.transaction((tx) =>
        createTransfer(
          tx,
          {
            fromLocationId: from,
            toLocationId: to,
            reason: 'Surtir la tienda de prueba',
            items,
          },
          everywhere(SENDER)
        )
      )
    ).id;
  const dispatch = (id: number, actor = everywhere(SENDER)) =>
    db.transaction((tx) => dispatchTransfer(tx, id, actor));
  const receive = (
    id: number,
    arrived: [number, number][],
    discrepancyNote?: string,
    actor = everywhere(RECEIVER)
  ) =>
    db.transaction((tx) =>
      receiveTransfer(
        tx,
        id,
        {
          items: arrived.map(([productId, quantityReceived]) => ({
            productId,
            quantityReceived,
          })),
          discrepancyNote,
        },
        actor
      )
    );
  const add = (locationId: number, productId: number, units: number) =>
    db.transaction((tx) =>
      recordManualMovement(
        tx,
        locationId,
        {
          productId,
          movementType: 'STOCK_IN',
          quantityDelta: units,
          reason: 'Conteo de la suite 131',
        },
        { userId: SENDER, ip: null }
      )
    );
  const switchOff = (id: number) =>
    db.transaction((tx) => updateLocation(tx, id, { isActive: false }, till));
  const switchOn = () =>
    db.transaction((tx) => updateLocation(tx, north, { isActive: true }, till));
  const till = {
    userId: SENDER,
    roles: ['owner'],
    supervisor: true,
    ip: '127.0.0.1',
  };
  const openTill = (locationId: number) =>
    db.transaction((tx) => openShift(tx, locationId, 1_000_000, till));
  const closeTills = async () => {
    await db.query(
      "UPDATE pos_shifts SET status = 'CLOSED', closed_at = UTC_TIMESTAMP(), closed_by_user_id = cashier_user_id, expected_cash_mxn_cents = 0, counted_cash_mxn_cents = 0, cash_difference_mxn_cents = 0 WHERE cashier_user_id = ? AND status = 'OPEN'",
      [SENDER]
    );
  };
  const sell = async (locationId: number, terminal = false) => {
    const sale = done(
      await db.transaction((tx) =>
        sellAtCounter(
          tx,
          {
            items: [{ sku: SKUS[0], quantity: 1 }],
            payment: terminal
              ? {
                  method: 'POS_CARD_MANUAL',
                  terminalAuthCode: '131131',
                  cardLastFour: '4242',
                  cardBrand: 'VISA',
                  voucherFolio: 'F-131',
                  confirmedAmountMxnCents: PRICE,
                }
              : { method: 'POS_CASH', tenderedMxnCents: 100_000_000 },
          },
          {
            locationId,
            actor: till,
            secrets,
            mode: 'sandbox',
            now: new Date(),
          }
        )
      )
    );
    orders.push(sale.orderNumber);
    return sale;
  };
  const LINE: { sku: string; quantity: number }[] = [
    { sku: SKUS[0], quantity: 1 },
  ];
  const bringBack = (orderNumber: string, counterLocationId: number) =>
    db.transaction((tx) =>
      requestReturn(
        tx,
        {
          orderNumber,
          userId: SENDER,
          request: { items: LINE, reason: 'DEFECT' },
          now: new Date(),
          counterLocationId,
        },
        { userId: SENDER, ip: null }
      )
    );
  const prepare = (id: number, refundMxnCents: number) =>
    db.transaction((tx) =>
      prepareReturn(
        tx,
        id,
        { refundMxnCents, restock: true, processorRefundedCents: 0 },
        { userId: SENDER, ip: null },
        new Date()
      )
    );
  const confirm = (
    id: number,
    refundMethod: 'CASH' | 'TERMINAL',
    manualReference: string | null = null
  ) =>
    confirmReturn(
      { db, processors: {}, now: () => new Date() },
      id,
      { userId: RECEIVER, canConfirm: true, manualReference, refundMethod },
      null
    );
  const both = async (sku: string = SKUS[0]) => [
    (await stockOf(sku)).stock,
    (await stockOf(sku, north)).stock,
  ];

  beforeAll(async () => {
    for (const [id, email] of [
      [SENDER, 'sender-131@example.test'],
      [RECEIVER, 'receiver-131@example.test'],
    ]) {
      await db.query(
        "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, '$argon2id$real-sql', 'Prueba 131')",
        [id, email]
      );
    }
    const store = await db.query(
      "INSERT INTO store_locations (code, name) VALUES ('PRUEBA_131', 'Tienda 131')"
    );
    north = (store as unknown as { insertId: number }).insertId;
    await addProduct(SKUS[0], 'itest-131a', 0);
    await addProduct(SKUS[1], 'itest-131b', 0);
    const rows = await db.query<{ id: number }>(
      'SELECT id FROM products WHERE sku IN (?) ORDER BY sku',
      [[...SKUS]]
    );
    ids.push(...rows.map((row) => row.id));
  });

  afterAll(async () => {
    await db.query(
      'DELETE m FROM pos_cash_movements m JOIN pos_shifts s ON s.id = m.shift_id WHERE s.cashier_user_id = ?',
      [SENDER]
    );
    await db.query('DELETE FROM inventory_movements WHERE product_id IN (?)', [
      ids,
    ]);
    await db.query('DELETE FROM stock_transfers WHERE requested_by = ?', [
      SENDER,
    ]);
    await db.query(
      'DELETE ri FROM order_return_items ri JOIN order_items i ON i.id = ri.order_item_id WHERE i.product_id IN (?)',
      [ids]
    );
    await db.query('DELETE FROM order_returns WHERE requested_by = ?', [
      SENDER,
    ]);
    await db.query('DELETE FROM order_items WHERE product_id IN (?)', [ids]);
    await db.query('DELETE FROM orders WHERE order_number IN (?)', [orders]);
    await db.query('DELETE FROM pos_shifts WHERE cashier_user_id = ?', [
      SENDER,
    ]);
    for (const id of ids) await dropProduct(id);
    await db.query('DELETE FROM user_locations WHERE user_id IN (?)', [
      [SENDER, RECEIVER],
    ]);
    await db.query('DELETE FROM store_locations WHERE id = ?', [north]);
    await db.query('DELETE FROM audit_log WHERE user_id IN (?)', [
      [SENDER, RECEIVER],
    ]);
    await db.query('DELETE FROM users WHERE id IN (?)', [[SENDER, RECEIVER]]);
  });

  /** A row of stock_transfers written by hand; what a case does not name is what REQUESTED needs. */
  const raw = (over: Record<string, unknown>) => {
    const row: Record<string, unknown> = {
      from: WEB,
      to: north,
      status: 'REQUESTED',
      ...over,
    };
    return db.query(
      "INSERT INTO stock_transfers (from_location_id, to_location_id, status, reason, discrepancy_note, requested_by, dispatched_by, dispatched_at, received_by, received_at, cancelled_by, cancelled_at) VALUES (?, ?, ?, 'Prueba', ?, ?, ?, ?, ?, ?, ?, ?)",
      [
        row.from,
        row.to,
        row.status,
        row.note ?? null,
        SENDER,
        row.dispatchedBy ?? null,
        row.dispatchedAt ?? null,
        row.receivedBy ?? null,
        row.receivedAt ?? null,
        row.cancelledBy ?? null,
        row.cancelledAt ?? null,
      ]
    );
  };
  const sent = { dispatchedBy: SENDER, dispatchedAt: NOW };
  const received = { receivedBy: RECEIVER, receivedAt: NOW };
  const cancelled = { cancelledBy: SENDER, cancelledAt: NOW };

  it.each([
    ['from a store to itself', { to: 'same' }, 'distinct'],
    ['in an unknown stage', { status: 'LOST' }, 'status'],
    [
      'received by who sent it',
      { status: 'RECEIVED', ...sent, ...received, receivedBy: SENDER },
      'dual_receive',
    ],
    ['only asked for, yet sent', { ...sent }, 'requested'],
    ['only asked for, yet cancelled', { ...cancelled }, 'requested'],
    ['on its way without a sender', { status: 'IN_TRANSIT' }, 'in_transit'],
    [
      'on its way, yet received',
      { status: 'IN_TRANSIT', ...sent, ...received },
      'in_transit',
    ],
    [
      'received without a sender',
      { status: 'RECEIVED', ...received },
      'completed',
    ],
    [
      'with a difference and no receiver',
      { status: 'DISCREPANCY', ...sent, note: 'Faltó una pieza' },
      'completed',
    ],
    [
      'cancelled after it was sent',
      { status: 'CANCELLED', ...cancelled, ...sent },
      'cancelled',
    ],
    ['cancelled by nobody', { status: 'CANCELLED' }, 'cancelled'],
    [
      'with a difference and no note',
      { status: 'DISCREPANCY', ...sent, ...received },
      'discrepancy_note',
    ],
    [
      'with a difference and an empty note',
      { status: 'DISCREPANCY', ...sent, ...received, note: '  ab   ' },
      'discrepancy_note',
    ],
  ])(
    'the database refuses a transfer %s',
    async (_name, over: Record<string, unknown>, check) => {
      await expect(
        raw(over.to === 'same' ? { ...over, to: WEB } : over)
      ).rejects.toThrow(`ck_stock_transfers_${check}`);
    }
  );

  it('refuses a line of nothing, more units than were asked for and a movement with the wrong sign', async () => {
    const id = await ask(WEB, north, [{ productId: ids[0], quantity: 2 }]);
    const line = (requested: number, arrived: number | null) =>
      db.query(
        'INSERT INTO stock_transfer_items (transfer_id, product_id, quantity_requested, quantity_received) VALUES (?, ?, ?, ?)',
        [id, ids[1], requested, arrived]
      );
    await expect(line(0, null)).rejects.toThrow(
      'ck_stock_transfer_items_requested'
    );
    await expect(line(2, 3)).rejects.toThrow(
      'ck_stock_transfer_items_received'
    );
    await expect(
      db.query(
        "INSERT INTO inventory_movements (location_id, product_id, movement_type, quantity_delta, stock_before, stock_after, reference_transfer_id) VALUES (?, ?, 'TRANSFER_OUT', 1, 0, 1, ?)",
        [WEB, ids[0], id]
      )
    ).rejects.toThrow('ck_inventory_movements_delta_sign');
    await db.transaction((tx) => cancelTransfer(tx, id, everywhere(SENDER)));
  });

  it('sends only what no order holds, receives with four eyes and keeps every unit accounted for (T1.1, T1.2)', async () => {
    await add(WEB, ids[0], 10);
    await add(WEB, ids[1], 3);
    await db.query(
      'UPDATE location_stock SET reserved_stock = 4 WHERE location_id = ? AND product_id = ?',
      [WEB, ids[0]]
    );
    const tooMany = await ask(WEB, north, [{ productId: ids[0], quantity: 7 }]);
    expect(await dispatch(tooMany)).toBe('TRANSFER_STOCK_INSUFFICIENT');
    expect(await stockOf(SKUS[0])).toEqual({ stock: 10, reserved: 4 });

    const id = await ask(WEB, north, [
      { productId: ids[1], quantity: 3 },
      { productId: ids[0], quantity: 6 },
    ]);
    // Whoever works only at the destination cannot send it.
    expect(await dispatch(id, actorOf(SENDER, north))).toBe(
      'LOCATION_ACCESS_FORBIDDEN'
    );
    expect(done(await dispatch(id))).toMatchObject({
      status: 'IN_TRANSIT',
      fromLocationId: WEB,
      toLocationName: 'Tienda 131',
      dispatchedByYou: true,
    });
    expect(await stockOf(SKUS[0])).toEqual({ stock: 4, reserved: 4 });
    expect(await dispatch(id)).toBe('TRANSFER_STATUS_CONFLICT');
    expect(
      await db.transaction((tx) => cancelTransfer(tx, id, everywhere(SENDER)))
    ).toBe('TRANSFER_STATUS_CONFLICT');

    const arrived: [number, number][] = [
      [ids[0], 5],
      [ids[1], 0],
    ];
    const note = 'Llegó una caja abierta';
    expect(await receive(id, arrived, note, everywhere(SENDER))).toBe(
      'TRANSFER_FOUR_EYES_REQUIRED'
    );
    expect(await receive(id, arrived)).toBe('TRANSFER_NOTE_REQUIRED');
    const end = done(await receive(id, arrived, note));
    expect(end).toMatchObject({ status: 'DISCREPANCY', discrepancyNote: note });
    expect(end.items.map((item) => item.quantityReceived).sort()).toEqual([
      0, 5,
    ]);
    // 6 left the origin and 5 entered here; the missing one is only in the transfer (C4).
    expect(await both()).toEqual([4, 5]);
    expect(await both(SKUS[1])).toEqual([0, 0]);
    const ledger = await db.query<Record<string, unknown>>(
      'SELECT location_id, product_id, movement_type, quantity_delta, stock_before, stock_after, reason, actor_user_id FROM inventory_movements WHERE reference_transfer_id = ? ORDER BY movement_type, product_id',
      [id]
    );
    const reason = `Traspaso #${id}`;
    const out = {
      location_id: WEB,
      movement_type: 'TRANSFER_OUT',
      reason,
      actor_user_id: SENDER,
    };
    expect(ledger).toEqual([
      {
        location_id: north,
        product_id: ids[0],
        movement_type: 'TRANSFER_IN',
        quantity_delta: 5,
        stock_before: 0,
        stock_after: 5,
        reason,
        actor_user_id: RECEIVER,
      },
      {
        ...out,
        product_id: ids[0],
        quantity_delta: -6,
        stock_before: 10,
        stock_after: 4,
      },
      {
        ...out,
        product_id: ids[1],
        quantity_delta: -3,
        stock_before: 3,
        stock_after: 0,
      },
    ]);
    // FC 139 T1.2: its movements carry its number and are found by its name in both languages,
    // each one only from its own store.
    const found = async (q: string, store: number) =>
      (
        await listMovements(db, {
          locationIds: [store],
          productId: ids[0],
          q,
          lang: q.startsWith('Traspaso') ? 'es-MX' : 'en',
          limit: 50,
          cursor: null,
        })
      ).items.map((row) => [row.movementType, row.transferId]);
    for (const q of [`Traspaso #${id}`, `Transfer #${id}`, `transfer #${id}`]) {
      expect(await found(q, WEB)).toEqual([['TRANSFER_OUT', id]]);
      expect(await found(q, north)).toEqual([['TRANSFER_IN', id]]);
    }
    expect(await found(`Transfer #${id}9`, WEB)).toEqual([]);
    const seen = await listTransfers(db, {
      userId: RECEIVER,
      locationIds: [north],
      status: 'DISCREPANCY',
      limit: 5,
      cursor: null,
    });
    expect(seen.items.map((item) => item.id)).toEqual([id]);
    await expect(
      getTransfer(db, id, { userId: RECEIVER, reached: [-1] })
    ).resolves.toBeNull();
    await db.query(
      'UPDATE location_stock SET reserved_stock = 0 WHERE location_id = ? AND product_id = ?',
      [WEB, ids[0]]
    );
  });

  it('keeps the account of whoever moved merchandise, and the way down refuses to forget it (P3)', async () => {
    expect(await hasStaffHistory(db, RECEIVER)).toBe(true);
    const down = readFileSync('migrations/042_down.sql', 'utf8');
    const guard = down.slice(
      down.indexOf('BEGIN NOT ATOMIC'),
      down.indexOf('END;\n\nALTER') + 4
    );
    expect(guard).toContain('SIGNAL');
    await expect(db.query(guard)).rejects.toThrow(
      '042_down: there are transfers between stores'
    );
  });

  it('gives the last units to one transfer, and never deadlocks when they cross (T2.4)', async () => {
    const [first, second] = [
      await ask(WEB, north, [{ productId: ids[0], quantity: 4 }]),
      await ask(WEB, north, [{ productId: ids[0], quantity: 4 }]),
    ];
    const outcomes = await Promise.all([dispatch(first), dispatch(second)]);
    expect(outcomes.filter((one) => typeof one === 'string')).toEqual([
      'TRANSFER_STOCK_INSUFFICIENT',
    ]);
    const gone = typeof outcomes[0] === 'string' ? second : first;
    // Two people receive it at once: it enters once.
    const twice = await Promise.all([
      receive(gone, [[ids[0], 4]]),
      receive(gone, [[ids[0], 4]]),
    ]);
    expect(twice.filter((one) => typeof one === 'string')).toEqual([
      'TRANSFER_STATUS_CONFLICT',
    ]);
    expect(await both()).toEqual([0, 9]);

    for (const id of ids) {
      await add(WEB, id, 20);
      await add(north, id, 20);
    }
    const lines = ids.map((productId) => ({ productId, quantity: 1 }));
    const crossing = [
      await ask(WEB, north, lines),
      await ask(north, WEB, [...lines].reverse()),
      await ask(WEB, north, [...lines].reverse()),
      await ask(north, WEB, lines),
    ];
    const before = [await both(), await both(SKUS[1])];
    const sentAll = await Promise.all([
      ...crossing.map((id) => dispatch(id)),
      add(WEB, ids[1], 1),
      add(north, ids[0], 1),
    ]);
    expect(sentAll.filter((one) => typeof one === 'string')).toEqual([]);
    const all = await Promise.all(
      crossing.map((id) =>
        receive(
          id,
          ids.map((productId) => [productId, 1])
        )
      )
    );
    expect(all.filter((one) => typeof one === 'string')).toEqual([]);
    expect([await both(), await both(SKUS[1])]).toEqual([
      [before[0][0], before[0][1] + 1],
      [before[1][0] + 1, before[1][1]],
    ]);
  });

  it('never leaves a till open or a transfer on its way in a store switched off (T1.5, C2)', async () => {
    const stillOpen = 'LOCATION_HAS_ACTIVE_OPERATIONS';
    for (let round = 0; round < 6; round += 1) {
      const [off, shift] = await Promise.all([
        switchOff(north),
        openTill(north),
      ]);
      // Exactly one of the two happens.
      expect([off, shift].filter((one) => typeof one === 'string')).toEqual([
        typeof off === 'string' ? stillOpen : 'LOCATION_NOT_FOUND',
      ]);
      await closeTills();
      await switchOn();
    }
    for (let round = 0; round < 6; round += 1) {
      const id = await ask(WEB, north, [{ productId: ids[1], quantity: 1 }]);
      const [off, on] = await Promise.all([switchOff(north), dispatch(id)]);
      expect([off, on].filter((one) => typeof one === 'string')).toEqual([
        typeof off === 'string' ? stillOpen : 'TRANSFER_LOCATION_INACTIVE',
      ]);
      await switchOn();
      if (typeof on !== 'string') {
        expect(await switchOff(north)).toBe(stillOpen);
        done(await receive(id, [[ids[1], 1]]));
      }
    }
  });

  it('takes back here what another store sold: this shelf, this till, once (T1.4, T2.5, T2.6)', async () => {
    done(await openTill(north));
    const sale = await sell(north);
    // Two stores ask for the only unit at once: one request.
    const asked = await Promise.all([
      bringBack(sale.orderNumber, WEB),
      bringBack(sale.orderNumber, north),
    ]);
    expect(asked.filter((one) => typeof one === 'string')).toEqual([
      'INVALID_QUANTITY_REJECT',
    ]);
    const made = asked.find((one) => typeof one !== 'string');
    if (made === undefined || typeof made === 'string') throw new Error();
    if (made.locationId === north) {
      done(
        await db.transaction((tx) =>
          reassignReturn(tx, made.id, WEB, { userId: SENDER, ip: null })
        )
      );
    }
    // Neither store may be switched off meanwhile: the one that sold it, here.
    await closeTills();
    expect(await switchOff(north)).toBe('LOCATION_HAS_ACTIVE_OPERATIONS');
    done(await prepare(made.id, sale.totalMxnCents));
    // Prepared, it no longer changes store.
    expect(
      await db.transaction((tx) =>
        reassignReturn(tx, made.id, north, { userId: SENDER, ip: null })
      )
    ).toBe('RETURN_STATUS_CONFLICT');
    // The cash leaves the store that received it: without its till there is none.
    done(await openTill(north));
    expect((await confirm(made.id, 'CASH')).body).toMatchObject({
      detail: 'POS_SHIFT_CLOSED_REJECT',
    });
    done(await openTill(WEB));
    const before = await both();
    const closed = await Promise.all([
      confirm(made.id, 'CASH'),
      confirm(made.id, 'CASH'),
    ]);
    expect(closed.map((one) => one.status)).toContain(200);
    expect(await both()).toEqual([before[0] + 1, before[1]]);
    const paid = await db.query<{ location_id: number }>(
      'SELECT s.location_id FROM pos_cash_movements m JOIN pos_shifts s ON s.id = m.shift_id WHERE m.return_id = ?',
      [made.id]
    );
    expect(paid).toEqual([{ location_id: WEB }]);
    // The board of either store shows it, with both.
    for (const store of [WEB, north]) {
      const board = await listReturns(db, {
        locationIds: [store],
        status: 'REFUNDED',
        channel: 'pos',
        includeBlocked: false,
        limit: 50,
        cursor: null,
      });
      expect(board.items.find((item) => item.id === made.id)).toMatchObject({
        locationId: WEB,
        orderLocationId: north,
      });
    }
  });

  it('confirms a charge of a terminal only in the store that made it, and opens the row of a product that store never had (T1.4, F07)', async () => {
    await closeTills();
    done(await openTill(north));
    const sale = await sell(north, true);
    await db.query(
      'DELETE FROM location_stock WHERE location_id = ? AND product_id = ?',
      [WEB, ids[0]]
    );
    const made = done(await bringBack(sale.orderNumber, WEB));
    done(await prepare(made.id, sale.totalMxnCents));
    const refusal = async (store: number, inCash = false) => {
      await db.transaction((tx) => replaceUserLocations(tx, RECEIVER, [store]));
      return refuseReturnConfirmation(
        db,
        { userId: RECEIVER, roles: ['staff_orders'] },
        made.id,
        inCash
      );
    };
    expect(await refusal(WEB)).toBe('LOCATION_ACCESS_FORBIDDEN');
    expect(await refusal(WEB, true)).toBeNull();
    expect(await refusal(north)).toBeNull();
    expect((await confirm(made.id, 'TERMINAL', 'REV-131')).status).toBe(200);
    expect(await stockOf(SKUS[0])).toEqual({ stock: 1, reserved: 0 });
  });

  it('moves to this store the return the buyer asked for elsewhere (P1)', async () => {
    const sale = await sell(north);
    const made = done(await bringBack(sale.orderNumber, north));
    const find = (locationId: number, items = LINE) =>
      findReturnToMove(db, {
        orderNumber: sale.orderNumber,
        items,
        locationId,
      });
    expect(await find(north)).toBeNull();
    expect(await find(WEB, [{ sku: SKUS[1], quantity: 1 }])).toBeNull();
    expect(await find(WEB)).toBe(made.id);
    // FC 145: the counter sees it before it asks, with nothing left to choose.
    const seen = await readCounterOrder(db, sale.orderNumber, new Date());
    expect(seen).toMatchObject({
      channel: 'pos',
      delivered: true,
      withinWindow: true,
      fullOrderOnly: false,
      expectedRefundMethod: 'CASH',
      orderLocationId: north,
      lines: [{ sku: SKUS[0], returnedQuantity: 1 }],
      openRequests: [
        { id: made.id, locationId: north, items: LINE, reason: made.reason },
      ],
    });
    const block = (at: Date | null) =>
      db.query('UPDATE orders SET blocked_at = ? WHERE order_number = ?', [
        at,
        sale.orderNumber,
      ]);
    const again = () => posReceipt(db, sale.orderNumber, 80, true);
    expect((await again())?.lines[2].trim()).toBe('REIMPRESION');
    await block(new Date());
    expect(await readCounterOrder(db, sale.orderNumber, new Date())).toBeNull();
    expect(await again()).toBeNull();
    await block(null);
    const moved = done(
      await db.transaction((tx) =>
        reassignReturn(tx, made.id, WEB, { userId: SENDER, ip: null })
      )
    );
    expect(moved).toMatchObject({ locationId: WEB, orderLocationId: north });
    const [trail] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'RETURN_REASSIGNED_LOCATION' AND entity_id = ?",
      [String(made.id)]
    );
    expect(Number(trail.n)).toBe(1);
  });

  it('counts the cash returns a store still has to pay: the 16 rows (FC 146 T1.4)', async () => {
    await closeTills();
    await add(WEB, ids[0], 1);
    done(await openTill(WEB));
    const before = await pendingCashReturns(db, WEB);
    const sale = await sell(WEB);
    const made = done(await bringBack(sale.orderNumber, WEB));
    /** Leaves the request and its order as a row of the table says, and counts them again. */
    const counted = async (
      here: boolean,
      status: string,
      cash: boolean,
      blocked: boolean
    ) => {
      await db.query(
        'UPDATE order_returns SET location_id = ?, status = ?, refund_mxn_cents = 100, restock = 1, prepared_by = ?, prepared_at = UTC_TIMESTAMP(), confirmed_by = ?, confirmed_at = UTC_TIMESTAMP() WHERE id = ?',
        [here ? WEB : north, status, SENDER, RECEIVER, made.id]
      );
      await db.query(
        'UPDATE orders SET payment_method_id = ?, blocked_at = ? WHERE order_number = ?',
        [cash ? 5 : 6, blocked ? new Date() : null, sale.orderNumber]
      );
      return (await pendingCashReturns(db, WEB)) - before;
    };
    const both = [false, true];
    const rows = both.flatMap((here) =>
      ['REFUNDED', 'REQUESTED', 'PREPARED', 'REFUNDING'].flatMap((status) =>
        both.flatMap((cash) =>
          both.map((blocked) => ({ here, status, cash, blocked }))
        )
      )
    );
    const seen: string[] = [];
    await rows.reduce(async (previous, row) => {
      await previous;
      const n = await counted(row.here, row.status, row.cash, row.blocked);
      if (n !== 0) seen.push(`${row.status}:${n}`);
      expect(n, JSON.stringify(row)).toBe(
        row.here && row.status !== 'REFUNDED' && row.cash && !row.blocked
          ? 1
          : 0
      );
    }, Promise.resolve());
    expect(seen).toEqual(['REQUESTED:1', 'PREPARED:1', 'REFUNDING:1']);
    await counted(true, 'REFUNDED', true, false);
    await closeTills();
  });
});

describe('the live catalog on real SQL (FC 128 F0)', () => {
  const START = new Date('2030-05-01T00:00:00.000Z');
  const END = new Date('2030-05-02T00:00:00.000Z');
  let id = 0;
  let north = 0;
  const live = async (asOf: Date) => {
    const answer = await listLiveCatalog(db, asOf);
    return {
      ...answer,
      row: answer.rows.find(({ slug }) => slug === 'itest-128'),
    };
  };
  const review = (rating: number, status: string) =>
    db.query(
      "INSERT INTO product_reviews (product_id, rating, title, body, display_name, locale, status) VALUES (?, ?, 'Buena', 'Cumple', 'Ana P.', 'es-MX', ?)",
      [id, rating, status]
    );

  beforeAll(async () => {
    await addProduct('ITEST-128', 'itest-128', 6);
    const [row] = await db.query<{ id: number }>(
      "SELECT id FROM products WHERE sku = 'ITEST-128'"
    );
    id = Number(row.id);
    await db.query(
      'INSERT INTO product_promotions (product_id, promo_price_mxn_cents, starts_at, ends_at) VALUES (?, 100000, ?, ?)',
      [id, START, END]
    );
    await db.query(
      "INSERT INTO store_locations (code, name) VALUES ('ITEST_128', 'Tienda de prueba')"
    );
    const [store] = await db.query<{ id: number }>(
      "SELECT id FROM store_locations WHERE code = 'ITEST_128'"
    );
    north = Number(store.id);
  });

  afterAll(async () => {
    await db.query('DELETE FROM product_reviews WHERE product_id = ?', [id]);
    await db.query('DELETE FROM product_promotions WHERE product_id = ?', [id]);
    await dropProduct(id);
    await db.query('DELETE FROM store_locations WHERE id = ?', [north]);
  });

  it('starts and ends an offer at its millisecond, with the boundary that follows', async () => {
    const before = await live(new Date(START.getTime() - 1));
    expect(before.row?.promo_price_mxn_cents).toBeNull();
    expect(before.nextPromoBoundary).toEqual(START);
    const first = await live(START);
    expect(Number(first.row?.promo_price_mxn_cents)).toBe(100000);
    expect(first.row?.promo_ends_at).toEqual(END);
    expect(first.nextPromoBoundary).toEqual(END);
    const last = await live(new Date(END.getTime() - 1));
    expect(Number(last.row?.promo_price_mxn_cents)).toBe(100000);
    expect((await live(END)).row?.promo_price_mxn_cents).toBeNull();
  });

  it('counts the free units of the web warehouse only', async () => {
    await db.query(
      'INSERT INTO location_stock (location_id, product_id, stock) VALUES (?, ?, 40)',
      [north, id]
    );
    await db.query(
      'UPDATE location_stock SET reserved_stock = 2 WHERE product_id = ? AND location_id = ?',
      [id, WEB]
    );
    expect(Number((await live(START)).row?.stock)).toBe(4);
  });

  it('adds up the published reviews and no other', async () => {
    await review(1, 'PENDING');
    expect((await live(START)).row?.rating_count).toBeNull();
    await review(5, 'PUBLISHED');
    await review(4, 'PUBLISHED');
    const { row } = await live(START);
    expect([Number(row?.rating_sum), Number(row?.rating_count)]).toEqual([
      9, 2,
    ]);
  });

  it('leaves out a retired product', async () => {
    await db.query('UPDATE products SET is_active = 0 WHERE id = ?', [id]);
    const answer = await live(START);
    expect(answer.row).toBeUndefined();
    expect(answer.complete).toBe(true);
  });
});

describe('the automatic publication of the catalog (autoPublish.ts, FC 130)', () => {
  const HASH = 'c'.repeat(64);
  const OTHER = 'd'.repeat(64);
  const EDITED = new Date('2026-12-24T17:50:00.001Z');
  const CAPTURED = new Date('2026-12-24T18:00:00.007Z');
  const SENT = new Date('2026-12-24T18:00:01.123Z');

  /** Sets the row by hand. */
  const set = (change: string, params: unknown[] = []) =>
    db.query(
      `UPDATE catalog_auto_publish_state SET ${change} WHERE id = 1`,
      params
    );
  const state = async () => {
    const [row] = await db.query<Record<string, unknown>>(
      'SELECT * FROM catalog_auto_publish_state'
    );
    return row;
  };
  const traces = async () => {
    const [row] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'AUTO_CATALOG_PUBLISH' AND user_id IS NULL"
    );
    return Number(row.n);
  };

  /** One process of the API; `reading` runs while its catalog is read. */
  const api = (reading: () => Promise<unknown> = async () => undefined) => {
    const github = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 204 })
    );
    const auto = createAutoPublish({
      db,
      sync: {
        token: async () => 'ghs_x',
        repository: 'owner/repo',
        syncSnapshot: async () => {
          await reading();
          return {
            outcome: 'SNAPSHOT_PUSHED',
            capturedAt: CAPTURED,
            catalogSha256: HASH,
          };
        },
      },
      status: {
        latestRun: async () => ({
          state: 'published',
          createdAt: '2026-12-24T10:00:00Z',
          event: 'push',
        }),
        forget: () => undefined,
      },
      now: () => SENT,
      fetchImpl: github,
    });
    return { auto, github };
  };

  beforeEach(async () => {
    await set(
      'pending_since = ?, last_edit_at = ?, last_dispatched_hash = NULL, last_dispatched_at = NULL, in_flight_until = NULL, failed_hash = NULL, failure_count = 0, next_retry_at = NULL',
      [EDITED, EDITED]
    );
  });

  it('sends one publication when two processes try at the same time', async () => {
    const before = await traces();
    const one = api();
    const two = api();
    const outcomes = await Promise.all([
      one.auto.tryAutoPublish('editorial'),
      two.auto.tryAutoPublish('editorial'),
    ]);
    expect(outcomes.filter((o) => o === 'AUTO_PUBLISH_DISPATCH')).toHaveLength(
      1
    );
    expect(one.github.mock.calls.length + two.github.mock.calls.length).toBe(1);
    expect(await traces()).toBe(before + 1);
    expect(await state()).toMatchObject({
      pending_since: null,
      last_dispatched_hash: HASH,
      last_dispatched_at: SENT,
      in_flight_until: null,
    });
  });

  it.each([
    ['a millisecond before the catalog was read is in it', -1, null],
    ['in the same millisecond still waits', 0, EDITED],
    ['later still waits', 1, EDITED],
  ])('an edit %s', async (_case, ms, pending) => {
    const edit = new Date(CAPTURED.getTime() + ms);
    await api(() => set('last_edit_at = ?', [edit])).auto.tryAutoPublish(
      'editorial'
    );
    expect(await state()).toMatchObject({
      last_dispatched_hash: HASH,
      pending_since: pending,
    });
  });

  it('gives back its own lease and never the one another process took', async () => {
    const theirs = new Date('2026-12-24T19:00:00.500Z');
    const outcome = await api(() =>
      set('in_flight_until = ?', [theirs])
    ).auto.tryAutoPublish('editorial');
    expect(outcome).toBe('AUTO_PUBLISH_DISPATCH');
    expect(await state()).toMatchObject({
      in_flight_until: theirs,
      last_dispatched_hash: null,
    });
  });

  it('keeps the failures of the catalog it sends, and drops those of another (O5)', async () => {
    await set('failed_hash = ?, failure_count = 2, next_retry_at = ?', [
      HASH,
      EDITED,
    ]);
    await api().auto.tryAutoPublish('periodic');
    expect(await state()).toMatchObject({
      failed_hash: HASH,
      failure_count: 2,
      next_retry_at: null,
    });
    await set(
      'failed_hash = ?, failure_count = 3, last_dispatched_at = NULL, last_dispatched_hash = NULL',
      [OTHER]
    );
    await api().auto.tryAutoPublish('periodic');
    expect(await state()).toMatchObject({
      failed_hash: null,
      failure_count: 0,
    });
  });

  it('notes the edits, the catalog already online and the button', async () => {
    const { auto } = api();
    await auto.markEditorialPending();
    expect(await state()).toMatchObject({
      pending_since: EDITED,
      last_edit_at: SENT,
    });
    await auto.seedSynchronizedHash(OTHER);
    await auto.seedSynchronizedHash(HASH);
    expect(await state()).toMatchObject({ last_dispatched_hash: OTHER });
    await set('in_flight_until = ?', [SENT]);
    await auto.recordManualDispatch({
      snapshotCapturedAt: null,
      catalogSha256: null,
      dispatchedAt: SENT,
    });
    // Without the moment of its catalog, no edit can be taken for published.
    expect(await state()).toMatchObject({
      last_dispatched_hash: OTHER,
      last_dispatched_at: SENT,
      pending_since: EDITED,
      in_flight_until: SENT,
    });
  });

  it.each([
    ['a count without its catalog', 'failure_count = 1'],
    ['a catalog without its count', "failed_hash = REPEAT('a', 64)"],
    ['a fourth failure', "failed_hash = REPEAT('a', 64), failure_count = 4"],
    ['a hash that is not one', "last_dispatched_hash = REPEAT('z', 64)"],
    [
      'a failed hash that is not one',
      "failed_hash = REPEAT('z', 64), failure_count = 1",
    ],
    ['a second row', 'id = 2'],
  ])('refuses %s', async (_case, change) => {
    await expect(set(change)).rejects.toThrow();
  });
});

describe('the development seed (migrations/seed_dev.sql, FC 140 T2.1)', () => {
  const FIX = "series_id = 'SF43718' AND determination_date = '2026-10-16'";

  // The database is shared: what the seed leaves must not reach the suites that come after.
  afterAll(async () => {
    const mine = "(SELECT id FROM products WHERE sku LIKE 'DEV-%')";
    await db.query(
      `DELETE FROM inventory_movements WHERE product_id IN ${mine}`
    );
    await db.query(`DELETE FROM location_stock WHERE product_id IN ${mine}`);
    await db.query("DELETE FROM products WHERE sku LIKE 'DEV-%'");
    await db.query(`DELETE FROM exchange_rates WHERE ${FIX}`);
  });

  it('loads whole on the current schema, and a second time adds nothing', async () => {
    const seed = readFileSync('migrations/seed_dev.sql', 'utf8');
    // As scripts/migrateDb.ts --seed-dev runs it: the whole file in one query.
    const connection = await mysql.createConnection({
      ...CONNECTION,
      multipleStatements: true,
      charset: 'utf8mb4',
    });
    try {
      for (const run of ['first', 'second']) {
        await connection.query(seed);
        const [left] = await db.query<Record<string, number>>(
          `SELECT (SELECT COUNT(*) FROM products WHERE sku LIKE 'DEV-%') AS products, (SELECT COUNT(*) FROM location_stock s JOIN products p ON p.id = s.product_id WHERE p.sku LIKE 'DEV-%') AS stock, (SELECT COUNT(*) FROM inventory_movements m JOIN products p ON p.id = m.product_id WHERE p.sku LIKE 'DEV-%' AND m.movement_type = 'INITIAL_STOCK') AS movements, (SELECT COUNT(*) FROM exchange_rates WHERE ${FIX}) AS rates`
        );
        expect({ run, ...left }).toEqual({
          run,
          products: 3,
          stock: 3,
          movements: 2,
          rates: 1,
        });
      }
    } finally {
      await connection.end();
    }
  });
});
