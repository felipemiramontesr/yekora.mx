/**
 * Privacy of the account on the database (FC 080, K-64d, LFPDPPP): the consent to marketing mail,
 * the copy of everything the store keeps of a person (T1.2, T2.4) and the erasure of the account
 * (T1.3a, T2.1, T2.2, T2.7).
 *
 * The copy is opened in memory and holds no password hash, no authenticator secret, no code and
 * no token. The erasure deletes the account; its orders, invoices and returns stay, sealed and
 * without an owner, for as long as the tax law asks.
 *
 * @module
 */
import type {
  PendingOperations,
  PrivacyExport,
  PrivacyPreferences,
} from '../../../../lib/account/privacyTypes';
import { listAddresses } from './accountAddresses';
import { listDevices, listSessions } from './accountSecurity';
import { computeRetentionDeadline } from '../lib/retentionGates';
import { decryptPii } from './checkoutCrypto';
import type { Db, TxQuery } from './db';
import { listStockAlerts, listWishlist } from './engagement';
import { readFiscalProfile } from './fiscalProfiles';
import { totpOf } from './identity';
import { listOwnReviews } from './reviews';

/** What the privacy routes need to know of an account before touching it. */
export interface PrivacyAccount {
  email: string;
  full_name: string;
  password_hash: string;
  preferred_locale: string;
  is_active: number;
}

/**
 * Reads the account and locks its row until the transaction ends, so nothing new can be hung on
 * it while its cancellation is judged: an order placed meanwhile waits and then finds no account.
 *
 * @param tx - Transaction.
 * @param userId - The account.
 * @returns The account, or null when there is none.
 */
export async function lockAccount(
  tx: TxQuery,
  userId: string
): Promise<PrivacyAccount | null> {
  const [row] = await tx.query<PrivacyAccount>(
    'SELECT email, full_name, password_hash, preferred_locale, is_active FROM users WHERE id = ? FOR UPDATE',
    [userId]
  );
  return row ?? null;
}

/**
 * Whether the account is active (T1.1, T1.2: `users.is_active = 1`).
 *
 * @param db - Database port.
 * @param userId - The account.
 * @returns True only for an existing, active account.
 */
export async function isActiveAccount(
  db: TxQuery,
  userId: string
): Promise<boolean> {
  const [row] = await db.query<{ is_active: number }>(
    'SELECT is_active FROM users WHERE id = ?',
    [userId]
  );
  return Number(row?.is_active) === 1;
}

/**
 * The consent of the account to marketing mail; no row is no consent (T2.3).
 *
 * @param db - Database port or transaction.
 * @param userId - The account.
 * @returns The preference and when it was last answered.
 */
export async function readPreferences(
  db: TxQuery,
  userId: string
): Promise<PrivacyPreferences> {
  const [row] = await db.query<{
    marketing_opt_in: number;
    marketing_consent_at: Date | null;
  }>(
    'SELECT marketing_opt_in, marketing_consent_at FROM user_privacy_preferences WHERE user_id = ?',
    [userId]
  );
  return {
    marketingOptIn: Number(row?.marketing_opt_in ?? 0) === 1,
    consentedAt: row?.marketing_consent_at?.toISOString() ?? null,
  };
}

/**
 * Stores the answer to marketing mail with its moment and address (T0.3).
 * The moment is UTC whatever the clock of the server: the driver reads DATETIME as UTC.
 *
 * @param tx - Transaction.
 * @param answer - The account, what it answered and from where.
 */
export async function savePreferences(
  tx: TxQuery,
  answer: { userId: string; marketingOptIn: boolean; ip: string }
): Promise<void> {
  await tx.query(
    'INSERT INTO user_privacy_preferences (user_id, marketing_opt_in, marketing_consent_at, marketing_consent_ip) VALUES (?, ?, UTC_TIMESTAMP(), ?) ON DUPLICATE KEY UPDATE marketing_opt_in = VALUES(marketing_opt_in), marketing_consent_at = UTC_TIMESTAMP(), marketing_consent_ip = VALUES(marketing_consent_ip)',
    [answer.userId, answer.marketingOptIn ? 1 : 0, answer.ip]
  );
}

/**
 * How many copies the account asked for in the last hour, by the database's own clock.
 *
 * @param db - Database port.
 * @param userId - The account.
 * @returns The count.
 */
export async function exportsInTheLastHour(
  db: TxQuery,
  userId: string
): Promise<number> {
  const [row] = await db.query<{ n: number }>(
    "SELECT COUNT(*) AS n FROM audit_log WHERE user_id = ? AND action = 'PERSONAL_DATA_EXPORTED' AND created_at > NOW() - INTERVAL 1 HOUR",
    [userId]
  );
  // A count always answers one row.
  return Number(row.n);
}

/** The orders of the account with the contact and address each one was placed with. */
async function ordersOf(db: Db, key: Buffer, userId: string) {
  const rows = await db.query<{
    order_number: string;
    status: string;
    currency: string;
    total_mxn_cents: number;
    created_at: Date;
    paid_at: Date | null;
    customer_name_enc: Buffer;
    customer_email_enc: Buffer;
    customer_phone_enc: Buffer;
    shipping_address_enc: Buffer;
  }>(
    'SELECT o.order_number, s.code AS status, o.currency, o.total_mxn_cents, o.created_at, o.paid_at, o.customer_name_enc, o.customer_email_enc, o.customer_phone_enc, o.shipping_address_enc FROM orders o JOIN order_statuses s ON s.id = o.status_id WHERE o.user_id = ? ORDER BY o.id',
    [userId]
  );
  const items = await db.query<{
    order_number: string;
    sku: string;
    quantity: number;
    line_total_mxn_cents: number;
  }>(
    'SELECT o.order_number, i.sku, i.quantity, i.line_total_mxn_cents FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.user_id = ? ORDER BY i.id',
    [userId]
  );
  return rows.map((order) => {
    const open = (field: Parameters<typeof decryptPii>[2], sealed: Buffer) =>
      decryptPii(key, order.order_number, field, sealed);
    return {
      orderNumber: order.order_number,
      status: order.status,
      currency: order.currency,
      totalMxnCents: order.total_mxn_cents,
      createdAt: order.created_at.toISOString(),
      paidAt: order.paid_at?.toISOString() ?? null,
      name: open('customer_name', order.customer_name_enc),
      email: open('customer_email', order.customer_email_enc),
      phone: open('customer_phone', order.customer_phone_enc),
      shippingAddress: JSON.parse(
        open('shipping_address', order.shipping_address_enc)
      ) as unknown,
      items: items
        .filter((item) => item.order_number === order.order_number)
        .map((item) => ({
          sku: item.sku,
          quantity: item.quantity,
          totalMxnCents: item.line_total_mxn_cents,
        })),
    };
  });
}

/** The invoices the account asked for, or that belong to its orders. */
async function invoicesOf(db: Db, key: Buffer, userId: string) {
  const rows = await db.query<{
    order_number: string;
    status: string;
    rfc: string;
    tax_system: string;
    cfdi_use: string;
    legal_name_enc: Buffer;
    postal_code_enc: Buffer;
    email_for_invoice_enc: Buffer;
    requested_at: Date;
  }>(
    'SELECT o.order_number, r.status, r.rfc, r.tax_system, r.cfdi_use, r.legal_name_enc, r.postal_code_enc, r.email_for_invoice_enc, r.requested_at FROM invoice_requests r JOIN orders o ON o.id = r.order_id WHERE r.user_id = ? OR o.user_id = ? ORDER BY r.id',
    [userId, userId]
  );
  return rows.map((request) => ({
    orderNumber: request.order_number,
    status: request.status,
    rfc: request.rfc,
    taxSystem: request.tax_system,
    cfdiUse: request.cfdi_use,
    legalName: decryptPii(
      key,
      request.order_number,
      'fiscal_legal_name',
      request.legal_name_enc
    ),
    postalCode: decryptPii(
      key,
      request.order_number,
      'fiscal_postal_code',
      request.postal_code_enc
    ),
    email: decryptPii(
      key,
      request.order_number,
      'invoice_email',
      request.email_for_invoice_enc
    ),
    requestedAt: request.requested_at.toISOString(),
  }));
}

/**
 * The returns of the account's own orders (FC 136 T1.1, T1.2).
 *
 * Only the owner of the order counts, never who asked for the return: the staff who receives one at
 * the counter would otherwise take a customer's return in the copy of their own account. The amount
 * travels once a second person confirmed it. The comment stays, whoever wrote it and without saying
 * who, as `crmNotes` does: it is data the store keeps about the person (right of access, LFPDPPP).
 */
async function returnsOf(db: Db, userId: string) {
  const rows = await db.query<{
    order_number: string;
    status: string;
    reason: string;
    comment: string | null;
    refund_mxn_cents: number | null;
    created_at: Date;
  }>(
    "SELECT o.order_number, r.status, r.reason, r.comment, CASE WHEN r.status IN ('REFUNDING', 'REFUNDED') THEN r.refund_mxn_cents ELSE NULL END AS refund_mxn_cents, r.created_at FROM order_returns r JOIN orders o ON o.id = r.order_id WHERE o.user_id = ? ORDER BY r.id",
    [userId]
  );
  return rows.map((returned) => ({
    orderNumber: returned.order_number,
    status: returned.status,
    reason: returned.reason,
    comment: returned.comment,
    refundMxnCents:
      returned.refund_mxn_cents === null
        ? null
        : Number(returned.refund_mxn_cents),
    createdAt: returned.created_at.toISOString(),
  }));
}

/**
 * What the staff wrote about the person (FC 087 T2.3): the text and when, never who wrote it.
 */
async function crmNotesOf(db: Db, userId: string) {
  const rows = await db.query<{ body: string; created_at: Date }>(
    'SELECT body, created_at FROM customer_notes WHERE user_id = ? ORDER BY created_at, id',
    [userId]
  );
  return rows.map((note) => ({
    body: note.body,
    createdAt: note.created_at.toISOString(),
  }));
}

/** The profile of the account, without anything that opens it. */
async function profileOf(db: Db, key: Buffer, userId: string) {
  const [row] = await db.query<{
    email: string;
    full_name: string;
    phone_enc: Buffer | null;
    preferred_locale: string;
    created_at: Date;
    updated_at: Date;
  }>(
    'SELECT email, full_name, phone_enc, preferred_locale, created_at, updated_at FROM users WHERE id = ?',
    [userId]
  );
  return {
    id: userId,
    email: row.email,
    fullName: row.full_name,
    phone: row.phone_enc
      ? decryptPii(key, userId, 'user_phone', row.phone_enc)
      : null,
    preferredLocale: row.preferred_locale,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * Everything the store keeps of a person, opened for them (T1.2, T0.2, T2.4).
 *
 * @param db - Database port.
 * @param key - CHECKOUT_PII_KEY.
 * @param userId - The account.
 * @param now - Clock.
 * @returns The copy.
 * @throws When a stored value does not authenticate.
 */
export async function exportAccount(
  db: Db,
  key: Buffer,
  userId: string,
  now: Date
): Promise<PrivacyExport> {
  const [sessions, devices, totp] = await Promise.all([
    listSessions(db, userId, '', now),
    listDevices(db, userId, now),
    totpOf(db, userId),
  ]);
  return {
    generatedAt: now.toISOString(),
    profile: await profileOf(db, key, userId),
    addresses: await listAddresses(db, key, userId),
    preferences: await readPreferences(db, userId),
    fiscal: await readFiscalProfile(db, key, userId),
    orders: await ordersOf(db, key, userId),
    returns: await returnsOf(db, userId),
    invoices: await invoicesOf(db, key, userId),
    crmNotes: await crmNotesOf(db, userId),
    wishlist: await listWishlist(db, userId),
    stockAlerts: await listStockAlerts(db, userId),
    reviews: await listOwnReviews(db, userId),
    security: {
      twoFactorEnabled: totp?.enabled ?? false,
      openSessions: sessions.length,
      rememberedDevices: devices.length,
    },
  };
}

/**
 * Whether the account ever acted as staff: those columns forbid deleting it (T1.3a C). A return asked
 * for on someone else's order is staff work too (FC 136 T1.4); on one's own order it is not.
 *
 * @param tx - Transaction.
 * @param userId - The account.
 * @returns True when some record names it as the one who did a staff action.
 */
export async function hasStaffHistory(
  tx: TxQuery,
  userId: string
): Promise<boolean> {
  const [row] = await tx.query<{ n: number }>(
    'SELECT (EXISTS (SELECT 1 FROM order_returns WHERE prepared_by = ? OR confirmed_by = ?) OR EXISTS (SELECT 1 FROM order_returns r JOIN orders o ON o.id = r.order_id WHERE r.requested_by = ? AND (o.user_id IS NULL OR o.user_id <> ?)) OR EXISTS (SELECT 1 FROM invoice_requests WHERE fulfilled_by_user_id = ? OR cancelled_by_user_id = ?) OR EXISTS (SELECT 1 FROM order_invoices WHERE uploaded_by_user_id = ?) OR EXISTS (SELECT 1 FROM payments_mode_tickets WHERE requested_by = ? OR confirmed_by = ?) OR EXISTS (SELECT 1 FROM pos_shifts WHERE cashier_user_id = ? OR closed_by_user_id = ?) OR EXISTS (SELECT 1 FROM pos_cash_movements WHERE authorized_by_user_id = ?) OR EXISTS (SELECT 1 FROM orders WHERE pos_cashier_id = ?) OR EXISTS (SELECT 1 FROM inventory_movements WHERE actor_user_id = ?) OR EXISTS (SELECT 1 FROM stock_transfers WHERE requested_by = ? OR dispatched_by = ? OR received_by = ? OR cancelled_by = ?) OR EXISTS (SELECT 1 FROM product_promotions WHERE created_by = ?) OR EXISTS (SELECT 1 FROM coupons WHERE created_by = ?) OR EXISTS (SELECT 1 FROM crm_tags WHERE created_by = ?) OR EXISTS (SELECT 1 FROM customer_tag_links WHERE assigned_by = ?) OR EXISTS (SELECT 1 FROM customer_notes WHERE author_user_id = ?) OR EXISTS (SELECT 1 FROM email_campaigns WHERE created_by = ? OR launched_by = ?)) AS n',
    Array.from({ length: 25 }, () => userId)
  );
  return Number(row.n) === 1;
}

/**
 * What is still open of the account (T1.3a O, T2.7): orders in status 1, 2, 6, 7 or 8
 * (PENDING_PAYMENT, PAID, NEEDS_REVIEW, PREPARING, SHIPPED), returns not refunded yet and invoice
 * requests still pending.
 *
 * @param tx - Transaction.
 * @param userId - The account.
 * @returns Which of the three there are.
 */
export async function pendingOperations(
  tx: TxQuery,
  userId: string
): Promise<PendingOperations> {
  const [row] = await tx.query<{
    orders: number;
    returns: number;
    invoices: number;
  }>(
    "SELECT EXISTS (SELECT 1 FROM orders WHERE user_id = ? AND status_id IN (1, 2, 6, 7, 8)) AS orders, EXISTS (SELECT 1 FROM order_returns r JOIN orders o ON o.id = r.order_id WHERE o.user_id = ? AND r.status IN ('REQUESTED', 'PREPARED', 'REFUNDING')) AS returns, EXISTS (SELECT 1 FROM invoice_requests r JOIN orders o ON o.id = r.order_id WHERE (r.user_id = ? OR o.user_id = ?) AND r.status = 'PENDING') AS invoices",
    Array.from({ length: 4 }, () => userId)
  );
  return {
    hasActiveOrders: Number(row.orders) === 1,
    hasOpenReturns: Number(row.returns) === 1,
    hasPendingInvoices: Number(row.invoices) === 1,
  };
}

/** What the cancellation mail says is blocked (FC 096, LFPDPPP art. 24). */
interface BlockedSummary {
  /** How many orders of the account the cancellation blocks. */
  blockedOrdersCount: number;
  /** When the last of those terms ends, or null when there is nothing to block. */
  blockedUntilIso: string | null;
}

/**
 * Counts the orders the cancellation is about to block and finds the day the last of their terms
 * ends. It reads them while they still name their owner, before the account goes.
 *
 * @param tx - Transaction.
 * @param userId - The account.
 * @returns The count and the latest deadline (ISO), null without orders.
 */
export async function summarizeBlockedOrders(
  tx: TxQuery,
  userId: string
): Promise<BlockedSummary> {
  const rows = await tx.query<{ created_at: Date }>(
    'SELECT created_at FROM orders WHERE user_id = ?',
    [userId]
  );
  const latest = Math.max(
    ...rows.map((row) =>
      computeRetentionDeadline(new Date(row.created_at)).getTime()
    )
  );
  return {
    blockedOrdersCount: rows.length,
    blockedUntilIso: rows.length === 0 ? null : new Date(latest).toISOString(),
  };
}

/**
 * Deletes the account. What hangs on it goes with it (addresses, sessions, devices, second
 * factor, Stripe link, fiscal profile, preferences); orders, invoice requests and returns stay,
 * without an owner (T2.1, T2.2), and blocked: the orders are marked first, while they still name
 * their owner, because `fk_orders_user` sets that name to NULL the moment the account goes
 * (LFPDPPP Arts. 2-III, 10, 24; FC 095 T2.3). A blocked order leaves the everyday panel and is kept
 * only for the legal and tax duties until its term ends.
 *
 * @param tx - Transaction.
 * @param userId - The account.
 */
export async function deleteAccount(
  tx: TxQuery,
  userId: string
): Promise<void> {
  await tx.query(
    'UPDATE orders SET blocked_at = COALESCE(blocked_at, UTC_TIMESTAMP()) WHERE user_id = ?',
    [userId]
  );
  // FC 094: the reviews stay, with their rating and text, but nobody's name: the row loses its
  // account through ON DELETE SET NULL, and the name it shows is set before that.
  await tx.query(
    "UPDATE product_reviews SET display_name = IF(locale = 'en', 'Verified buyer', 'Cliente verificado') WHERE user_id = ?",
    [userId]
  );
  await tx.query('DELETE FROM users WHERE id = ?', [userId]);
}
