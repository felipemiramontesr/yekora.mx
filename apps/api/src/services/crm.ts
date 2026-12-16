/**
 * The CRM (FC 087, K-49 part A): the customer directory, the 360° card, the staff's notes and the
 * tags that segment customers.
 *
 * A customer of the CRM is an account whose only role is `customer` (T0.1): every staff account
 * holds `customer` too, so "has `customer`" alone would list the staff. The metrics are computed
 * here from paid, non-sandbox orders (`status_id IN (2, 7, 8, 9)`, `is_test = 0`) minus what their
 * refunded returns gave back (T2.1). A page of the directory costs four statements whatever its
 * size: the accounts, then the orders, the refunds and the tags of all of them at once.
 *
 * Notes are append-only and tags are retired, never erased (T0.2). Every write checks before it
 * writes, because a refusal is not rolled back by the idempotency layer, and audits in its own
 * transaction without the text of a note or any contact data (T2.2).
 *
 * @module
 */
import {
  type AssignedTag,
  type CrmCustomer,
  type CrmCustomerDetail,
  type CrmCustomerTags,
  type CrmMetricRanges,
  type CrmMetrics,
  type CrmNote,
  type CrmTag,
  type CrmTagCreate,
  type CrmTagPatch,
  segmentOf,
  VIP_LTV_MXN_CENTS,
  VIP_ORDER_COUNT,
} from '../../../../lib/account/crmTypes';
import { splitStatus } from '../../../../lib/checkout/checkoutTypes';
import { crmNumberOf } from '../lib/crmNumericSearch';
import { pageOf } from '../lib/keyset';
import { labelledSearchOf } from '../lib/searchLabels';
import { recordAudit } from './audit';
import { decryptPii } from './checkoutCrypto';
import type { Db, TxQuery } from './db';

/** Why a write of the CRM was refused. */
export type CrmRefusal =
  | 'CUSTOMER_NOT_FOUND'
  | 'CRM_TAG_NOT_FOUND'
  | 'CRM_TAG_SLUG_EXISTS'
  | 'CRM_TAG_ALREADY_ASSIGNED'
  | 'CUSTOMER_TAG_LINK_NOT_FOUND';

/** Who writes, for the audit. */
interface Actor {
  userId: string;
  ip: string | null;
}

/** A list's position: the sort key of the last row shown. */
interface Cursor<Key> {
  limit: number;
  cursor: Key | null;
}

const iso = (value: Date) => new Date(value).toISOString();

/** The language of a search. */
type SearchLang = 'es-MX' | 'en';

/** Escapes the wildcards of LIKE, so a search is only ever a prefix. */
function likePrefix(text: string): string {
  const escaped = text.replaceAll(/[\\%_]/g, String.raw`\$&`);
  return `${escaped}%`;
}

/**
 * The metrics of each customer of a set, net of refunds (T2.1). The campaigns use them too, so
 * their segment is the one the card shows (FC 088 T2.1).
 *
 * @param db - Database port or a transaction.
 * @param ids - The accounts.
 * @returns The metrics of each one, those without orders included.
 */
export async function metricsOf(
  db: Pick<Db, 'query'>,
  ids: readonly string[]
): Promise<Map<string, CrmMetrics>> {
  const [bought, refunded] = await Promise.all([
    db.query<{
      user_id: string;
      order_count: number;
      gross: number | string;
      last_order_at: Date;
    }>(
      `SELECT user_id, COUNT(*) AS order_count, SUM(total_mxn_cents) AS gross, MAX(created_at) AS last_order_at FROM orders WHERE user_id IN (?) AND blocked_at IS NULL AND is_test = 0 AND status_id IN (2, 7, 8, 9) GROUP BY user_id`,
      [ids]
    ),
    db.query<{ user_id: string; refunded: number | string }>(
      `SELECT o.user_id, SUM(r.refund_mxn_cents) AS refunded FROM order_returns r JOIN orders o ON o.id = r.order_id WHERE o.user_id IN (?) AND o.blocked_at IS NULL AND o.is_test = 0 AND o.status_id IN (2, 7, 8, 9) AND r.status = 'REFUNDED' GROUP BY o.user_id`,
      [ids]
    ),
  ]);
  const back = new Map(
    refunded.map((row) => [row.user_id, Number(row.refunded)])
  );
  const found = new Map(bought.map((row) => [row.user_id, row]));
  return new Map(
    ids.map((id) => {
      const row = found.get(id);
      const orderCount = Number(row?.order_count ?? 0);
      const ltvMxnCents = Math.max(
        0,
        Number(row?.gross ?? 0) - (back.get(id) ?? 0)
      );
      return [
        id,
        {
          orderCount,
          ltvMxnCents,
          avgTicketMxnCents:
            orderCount === 0 ? 0 : Math.round(ltvMxnCents / orderCount),
          lastOrderAt: row ? iso(row.last_order_at) : null,
          segment: segmentOf(ltvMxnCents, orderCount),
        },
      ];
    })
  );
}

/** The tags each customer of a set carries, by name. */
async function tagsOf(
  db: Pick<Db, 'query'>,
  ids: readonly string[]
): Promise<Map<string, AssignedTag[]>> {
  const rows = await db.query<{
    user_id: string;
    id: number;
    slug: string;
    name: string;
    is_active: number;
  }>(
    'SELECT l.user_id, t.id, t.slug, t.name, t.is_active FROM customer_tag_links l JOIN crm_tags t ON t.id = l.tag_id WHERE l.user_id IN (?) ORDER BY t.name, t.id',
    [ids]
  );
  const tags = new Map<string, AssignedTag[]>(ids.map((id) => [id, []]));
  for (const row of rows) {
    tags.get(row.user_id)?.push({
      id: Number(row.id),
      slug: row.slug,
      name: row.name,
      isActive: Number(row.is_active) === 1,
    });
  }
  return tags;
}

/** An account of the directory as stored. */
interface StoredCustomer {
  id: string;
  email: string;
  full_name: string;
  created_at: Date;
  opt_in: number;
}

/**
 * One page of the directory, newest account first (T2.5: by cursor, no OFFSET), with the metrics
 * and tags of the page read at once (no N+1). `search` keeps the start of an e-mail or a name
 * (Q03); `q` finds any word a row shows: the name, the e-mail, a tag, the consent and the segment
 * in words (FC 105 F2), and its figures: a count of paid orders, an LTV (FC 105 F3b). The ranges
 * of paid orders and LTV bound the page (T1.5).
 *
 * @param db - Database port.
 * @param query - The filters, the searches, page size and where the previous page ended.
 * @returns The page.
 */
export async function listCustomers(
  db: Db,
  query: Cursor<{ t: string; u: string }> & {
    tagSlug?: string;
    marketingOptIn?: boolean;
    search?: string;
    q?: string;
    lang?: SearchLang;
  } & CrmMetricRanges
) {
  const at = query.cursor === null ? null : new Date(query.cursor.t);
  const id = query.cursor?.u ?? null;
  const tag = query.tagSlug ?? null;
  const optIn =
    query.marketingOptIn === undefined ? null : Number(query.marketingOptIn);
  const prefix = query.search === undefined ? null : likePrefix(query.search);
  // FC 105 F2: `q` finds what a row shows, the consent and the segment by their words too. The
  // segment is computed per account only when the words name one.
  const consent = labelledSearchOf(query.q, query.lang, (words) => ({
    '1': words.account.crm.optInStatus.yes,
    '0': words.account.crm.optInStatus.no,
  }));
  const segmentSearch = labelledSearchOf(
    query.q,
    query.lang,
    (words) => words.account.crm.segments
  );
  const like = consent?.pattern ?? null;
  const optIns = consent?.codes ?? [''];
  const segments =
    segmentSearch === null || segmentSearch.codes[0] === ''
      ? null
      : segmentSearch.codes;
  // FC 105 F3b: the figures of a row (paid orders, LTV) by their number in `q` (layer 1) and by
  // range (layer 2, T1.5, judged by the route), computed per account only when asked.
  const figure = like === null ? null : crmNumberOf(query.q);
  const minOrders = query.minOrders ?? null;
  const maxOrders = query.maxOrders ?? null;
  const minLtv = query.minLtvMxnCents ?? null;
  const maxLtv = query.maxLtvMxnCents ?? null;
  const ranged = [minOrders, maxOrders, minLtv, maxLtv].some(
    (end) => end !== null
  );
  const rows = await db.query<StoredCustomer>(
    String.raw`SELECT u.id, u.email, u.full_name, u.created_at, COALESCE(p.marketing_opt_in, 0) AS opt_in FROM users u LEFT JOIN user_privacy_preferences p ON p.user_id = u.id WHERE EXISTS (SELECT 1 FROM user_roles c WHERE c.user_id = u.id AND c.role_id = 'customer') AND NOT EXISTS (SELECT 1 FROM user_roles s WHERE s.user_id = u.id AND s.role_id <> 'customer') AND (? IS NULL OR EXISTS (SELECT 1 FROM customer_tag_links l JOIN crm_tags t ON t.id = l.tag_id WHERE l.user_id = u.id AND t.slug = ?)) AND (? IS NULL OR COALESCE(p.marketing_opt_in, 0) = ?) AND (? IS NULL OR u.email LIKE ? OR u.full_name LIKE ?) AND (? = 0 OR (SELECT (? IS NULL OR COUNT(*) >= ?) AND (? IS NULL OR COUNT(*) <= ?) AND (? IS NULL OR GREATEST(0, COALESCE(SUM(o.total_mxn_cents), 0) - COALESCE((SELECT SUM(r.refund_mxn_cents) FROM order_returns r JOIN orders b ON b.id = r.order_id WHERE b.user_id = u.id AND b.blocked_at IS NULL AND b.is_test = 0 AND b.status_id IN (2, 7, 8, 9) AND r.status = 'REFUNDED'), 0)) >= ?) AND (? IS NULL OR GREATEST(0, COALESCE(SUM(o.total_mxn_cents), 0) - COALESCE((SELECT SUM(r.refund_mxn_cents) FROM order_returns r JOIN orders b ON b.id = r.order_id WHERE b.user_id = u.id AND b.blocked_at IS NULL AND b.is_test = 0 AND b.status_id IN (2, 7, 8, 9) AND r.status = 'REFUNDED'), 0)) <= ?) FROM orders o WHERE o.user_id = u.id AND o.blocked_at IS NULL AND o.is_test = 0 AND o.status_id IN (2, 7, 8, 9)) = 1) AND (? IS NULL OR u.email LIKE ? ESCAPE '\\' OR u.full_name LIKE ? ESCAPE '\\' OR CAST(COALESCE(p.marketing_opt_in, 0) AS CHAR) IN (?) OR EXISTS (SELECT 1 FROM customer_tag_links n JOIN crm_tags g ON g.id = n.tag_id WHERE n.user_id = u.id AND g.name LIKE ? ESCAPE '\\') OR (? = 1 AND (SELECT CASE WHEN GREATEST(0, COALESCE(SUM(o.total_mxn_cents), 0) - COALESCE((SELECT SUM(r.refund_mxn_cents) FROM order_returns r JOIN orders b ON b.id = r.order_id WHERE b.user_id = u.id AND b.blocked_at IS NULL AND b.is_test = 0 AND b.status_id IN (2, 7, 8, 9) AND r.status = 'REFUNDED'), 0)) >= ? OR COUNT(*) >= ? THEN 'VIP' WHEN COUNT(*) >= 2 THEN 'REPEAT' WHEN COUNT(*) = 1 THEN 'NEW' ELSE 'PROSPECT' END FROM orders o WHERE o.user_id = u.id AND o.blocked_at IS NULL AND o.is_test = 0 AND o.status_id IN (2, 7, 8, 9)) IN (?)) OR (? = 1 AND (SELECT COUNT(*) = ? OR CAST(FLOOR(GREATEST(0, COALESCE(SUM(o.total_mxn_cents), 0) - COALESCE((SELECT SUM(r.refund_mxn_cents) FROM order_returns r JOIN orders b ON b.id = r.order_id WHERE b.user_id = u.id AND b.blocked_at IS NULL AND b.is_test = 0 AND b.status_id IN (2, 7, 8, 9) AND r.status = 'REFUNDED'), 0)) / 100) AS CHAR) LIKE ? OR GREATEST(0, COALESCE(SUM(o.total_mxn_cents), 0) - COALESCE((SELECT SUM(r.refund_mxn_cents) FROM order_returns r JOIN orders b ON b.id = r.order_id WHERE b.user_id = u.id AND b.blocked_at IS NULL AND b.is_test = 0 AND b.status_id IN (2, 7, 8, 9) AND r.status = 'REFUNDED'), 0)) = ? FROM orders o WHERE o.user_id = u.id AND o.blocked_at IS NULL AND o.is_test = 0 AND o.status_id IN (2, 7, 8, 9)) = 1)) AND (? IS NULL OR u.created_at < ? OR (u.created_at = ? AND u.id < ?)) ORDER BY u.created_at DESC, u.id DESC LIMIT ?`,
    [
      tag,
      tag,
      optIn,
      optIn,
      prefix,
      prefix,
      prefix,
      ranged ? 1 : 0,
      minOrders,
      minOrders,
      maxOrders,
      maxOrders,
      minLtv,
      minLtv,
      maxLtv,
      maxLtv,
      like,
      like,
      like,
      optIns,
      like,
      segments === null ? 0 : 1,
      VIP_LTV_MXN_CENTS,
      VIP_ORDER_COUNT,
      segments ?? [''],
      figure === null ? 0 : 1,
      figure?.orders ?? -1,
      figure?.pesosPrefix ?? null,
      figure?.exactCents ?? -1,
      at,
      at,
      at,
      id,
      query.limit + 1,
    ]
  );
  const { rows: page, ...rest } = pageOf(rows, query.limit, (row) => ({
    t: iso(row.created_at),
    u: row.id,
  }));
  if (page.length === 0) return { items: [], ...rest };
  const ids = page.map((row) => row.id);
  const [metrics, tags] = await Promise.all([
    metricsOf(db, ids),
    tagsOf(db, ids),
  ]);
  const items: CrmCustomer[] = page.map((row) => ({
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    createdAt: iso(row.created_at),
    marketingOptIn: Number(row.opt_in) === 1,
    metrics: metrics.get(row.id) as CrmMetrics,
    tags: tags.get(row.id) as AssignedTag[],
  }));
  return { items, ...rest };
}

/**
 * The 360° card of one customer: profile without secrets, consent, metrics, tags, the last 20
 * orders and one page of notes. Null when the account is not a customer of the CRM.
 *
 * @param db - Database port.
 * @param key - CHECKOUT_PII_KEY, to open the phone; without it the phone reads null.
 * @param id - The account.
 * @param notes - The page of notes.
 * @returns The card, or null.
 * @throws When the stored phone does not authenticate.
 */
export async function readCustomer(
  db: Db,
  key: Buffer | null,
  id: string,
  notes: Cursor<{ t: string; i: number }>
): Promise<CrmCustomerDetail | null> {
  const [row] = await db.query<
    StoredCustomer & { phone_enc: Buffer | null; preferred_locale: string }
  >(
    `SELECT u.id, u.email, u.full_name, u.phone_enc, u.preferred_locale, u.created_at, COALESCE(p.marketing_opt_in, 0) AS opt_in FROM users u LEFT JOIN user_privacy_preferences p ON p.user_id = u.id WHERE u.id = ? AND EXISTS (SELECT 1 FROM user_roles c WHERE c.user_id = u.id AND c.role_id = 'customer') AND NOT EXISTS (SELECT 1 FROM user_roles s WHERE s.user_id = u.id AND s.role_id <> 'customer')`,
    [id]
  );
  if (row === undefined) return null;
  const at = notes.cursor === null ? null : new Date(notes.cursor.t);
  const noteId = notes.cursor?.i ?? null;
  const [metrics, tags, orders, noteRows] = await Promise.all([
    metricsOf(db, [id]),
    tagsOf(db, [id]),
    db.query<{
      order_number: string;
      status: string;
      total_mxn_cents: number;
      is_test: number;
      created_at: Date;
    }>(
      'SELECT o.order_number, s.code AS status, o.total_mxn_cents, o.is_test, o.created_at FROM orders o JOIN order_statuses s ON s.id = o.status_id WHERE o.user_id = ? AND o.blocked_at IS NULL ORDER BY o.created_at DESC, o.id DESC LIMIT 20',
      [id]
    ),
    db.query<{
      id: number;
      body: string;
      author_name: string;
      created_at: Date;
    }>(
      'SELECT n.id, n.body, a.full_name AS author_name, n.created_at FROM customer_notes n JOIN users a ON a.id = n.author_user_id WHERE n.user_id = ? AND (? IS NULL OR n.created_at < ? OR (n.created_at = ? AND n.id < ?)) ORDER BY n.created_at DESC, n.id DESC LIMIT ?',
      [id, at, at, at, noteId, notes.limit + 1]
    ),
  ]);
  const { rows: page, ...rest } = pageOf(noteRows, notes.limit, (note) => ({
    t: iso(note.created_at),
    i: Number(note.id),
  }));
  return {
    id,
    email: row.email,
    fullName: row.full_name,
    phone:
      key === null || row.phone_enc === null
        ? null
        : decryptPii(key, id, 'user_phone', row.phone_enc),
    preferredLocale: row.preferred_locale,
    createdAt: iso(row.created_at),
    marketingOptIn: Number(row.opt_in) === 1,
    metrics: metrics.get(id) as CrmMetrics,
    tags: tags.get(id) as AssignedTag[],
    recentOrders: orders.map((order) => ({
      orderNumber: order.order_number,
      ...splitStatus(order.status),
      totalMxnCents: Number(order.total_mxn_cents),
      isTest: Number(order.is_test) === 1,
      createdAt: iso(order.created_at),
    })),
    notes: { items: page.map(noteOf), ...rest },
  };
}

/** A note as the card shows it. */
function noteOf(row: {
  id: number;
  body: string;
  author_name: string;
  created_at: Date;
}): CrmNote {
  return {
    id: Number(row.id),
    body: row.body,
    authorName: row.author_name,
    createdAt: iso(row.created_at),
  };
}

/** Locks a customer of the CRM for a write; false when the account is not one (T1.2 C, T1.3 C). */
async function lockCustomer(tx: TxQuery, id: string): Promise<boolean> {
  const [row] = await tx.query<{ id: string }>(
    `SELECT u.id FROM users u WHERE u.id = ? AND EXISTS (SELECT 1 FROM user_roles c WHERE c.user_id = u.id AND c.role_id = 'customer') AND NOT EXISTS (SELECT 1 FROM user_roles s WHERE s.user_id = u.id AND s.role_id <> 'customer') FOR UPDATE`,
    [id]
  );
  return row !== undefined;
}

/**
 * Writes a note about a customer (T1.3), audited without its text.
 *
 * @param tx - The write's transaction.
 * @param customerId - The customer.
 * @param body - The validated, trimmed text.
 * @param actor - Who writes.
 * @returns The note, or why not.
 */
export async function addNote(
  tx: TxQuery,
  customerId: string,
  body: string,
  actor: Actor
): Promise<CrmNote | CrmRefusal> {
  if (!(await lockCustomer(tx, customerId))) return 'CUSTOMER_NOT_FOUND';
  const inserted = await tx.query(
    'INSERT INTO customer_notes (user_id, author_user_id, body) VALUES (?, ?, ?)',
    [customerId, actor.userId, body]
  );
  const noteId = (inserted as unknown as { insertId: number }).insertId;
  const [row] = await tx.query<{
    id: number;
    body: string;
    author_name: string;
    created_at: Date;
  }>(
    'SELECT n.id, n.body, a.full_name AS author_name, n.created_at FROM customer_notes n JOIN users a ON a.id = n.author_user_id WHERE n.id = ?',
    [noteId]
  );
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'CRM_NOTE_CREATED',
    entityType: 'crm',
    entityId: `customer:${customerId}`,
    before: null,
    after: { noteId, length: body.length },
    ip: actor.ip,
  });
  return noteOf(row);
}

/** A tag as stored. */
interface StoredTag {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  is_active: number;
  created_at: Date;
}

function tagOf(row: StoredTag): CrmTag {
  return {
    id: Number(row.id),
    slug: row.slug,
    name: row.name,
    description: row.description,
    isActive: Number(row.is_active) === 1,
    createdAt: iso(row.created_at),
  };
}

/** Reads one tag, locked, for a write. */
async function lockTag(tx: TxQuery, id: number): Promise<CrmTag | undefined> {
  const [row] = await tx.query<StoredTag>(
    'SELECT id, slug, name, description, is_active, created_at FROM crm_tags WHERE id = ? FOR UPDATE',
    [id]
  );
  return row === undefined ? undefined : tagOf(row);
}

/** What the audit keeps of a tag (its name is redacted by the audit's own rule). */
const termsOfTag = (tag: CrmTag) => ({
  slug: tag.slug,
  hasDescription: tag.description !== null,
  isActive: tag.isActive,
});

/**
 * One page of tags, by name (T2.5: by cursor, no OFFSET). `q` finds the name, the slug, the
 * description and the state in words («Activa», «Inactiva») (FC 105 F2).
 *
 * @param db - Database port.
 * @param query - Only the active ones, the search, page size and where the previous page ended.
 * @returns The page.
 */
export async function listTags(
  db: Db,
  query: Cursor<{ k: string; i: number }> & {
    activeOnly: boolean;
    q?: string;
    lang?: SearchLang;
  }
) {
  const found = labelledSearchOf(query.q, query.lang, (words) => ({
    '1': words.account.crm.tags.active,
    '0': words.account.crm.tags.inactive,
  }));
  const like = found?.pattern ?? null;
  const name = query.cursor?.k ?? null;
  const id = query.cursor?.i ?? null;
  const rows = await db.query<StoredTag>(
    String.raw`SELECT id, slug, name, description, is_active, created_at FROM crm_tags WHERE (? = 0 OR is_active = 1) AND (? IS NULL OR name LIKE ? ESCAPE '\\' OR CONVERT(slug USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR CAST(is_active AS CHAR) IN (?)) AND (? IS NULL OR name > ? OR (name = ? AND id > ?)) ORDER BY name, id LIMIT ?`,
    [
      query.activeOnly ? 1 : 0,
      like,
      like,
      like,
      like,
      found?.codes ?? [''],
      name,
      name,
      name,
      id,
      query.limit + 1,
    ]
  );
  const { rows: page, ...rest } = pageOf(rows, query.limit, (row) => ({
    k: row.name,
    i: Number(row.id),
  }));
  return { items: page.map(tagOf), ...rest };
}

/**
 * Creates a tag (T1.1), audited. A slug that exists is refused.
 *
 * @param tx - The write's transaction.
 * @param body - The validated tag.
 * @param actor - Who writes.
 * @returns The tag, or why not.
 */
export async function createTag(
  tx: TxQuery,
  body: CrmTagCreate,
  actor: Actor
): Promise<CrmTag | CrmRefusal> {
  const [taken] = await tx.query<{ id: number }>(
    'SELECT id FROM crm_tags WHERE slug = ? FOR UPDATE',
    [body.slug]
  );
  if (taken !== undefined) return 'CRM_TAG_SLUG_EXISTS';
  const inserted = await tx.query(
    'INSERT INTO crm_tags (slug, name, description, created_by) VALUES (?, ?, ?, ?)',
    [body.slug, body.name, body.description ?? null, actor.userId]
  );
  const id = (inserted as unknown as { insertId: number }).insertId;
  const tag = (await lockTag(tx, id)) as CrmTag;
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'CRM_TAG_CREATED',
    entityType: 'crm',
    entityId: `tag:${id}`,
    before: null,
    after: termsOfTag(tag),
    ip: actor.ip,
  });
  return tag;
}

/**
 * Changes a tag's name, description or whether it is active (T1.4), audited; its slug stays.
 *
 * @param tx - The write's transaction.
 * @param id - The tag.
 * @param patch - The validated change.
 * @param actor - Who writes.
 * @returns The tag, or why not.
 */
export async function patchTag(
  tx: TxQuery,
  id: number,
  patch: CrmTagPatch,
  actor: Actor
): Promise<CrmTag | CrmRefusal> {
  const before = await lockTag(tx, id);
  if (before === undefined) return 'CRM_TAG_NOT_FOUND';
  const merged = { ...before, ...patch };
  await tx.query(
    'UPDATE crm_tags SET name = ?, description = ?, is_active = ? WHERE id = ?',
    [merged.name, merged.description, merged.isActive ? 1 : 0, id]
  );
  const after = (await lockTag(tx, id)) as CrmTag;
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'CRM_TAG_UPDATED',
    entityType: 'crm',
    entityId: `tag:${id}`,
    before: termsOfTag(before),
    after: termsOfTag(after),
    ip: actor.ip,
  });
  return after;
}

/** The answer of a change of a customer's tags: the tags they carry now. */
async function tagsNow(
  tx: TxQuery,
  customerId: string
): Promise<CrmCustomerTags> {
  const tags = await tagsOf(tx, [customerId]);
  return { customerId, tags: tags.get(customerId) as AssignedTag[] };
}

/**
 * Gives a customer an active tag (T1.2 in order C → T → N), audited.
 *
 * @param tx - The write's transaction.
 * @param customerId - The customer.
 * @param tagId - The tag.
 * @param actor - Who writes.
 * @returns The customer's tags, or why not.
 */
export async function assignTag(
  tx: TxQuery,
  customerId: string,
  tagId: number,
  actor: Actor
): Promise<CrmCustomerTags | CrmRefusal> {
  if (!(await lockCustomer(tx, customerId))) return 'CUSTOMER_NOT_FOUND';
  const tag = await lockTag(tx, tagId);
  if (!tag?.isActive) return 'CRM_TAG_NOT_FOUND';
  const [linked] = await tx.query<{ tag_id: number }>(
    'SELECT tag_id FROM customer_tag_links WHERE user_id = ? AND tag_id = ?',
    [customerId, tagId]
  );
  if (linked !== undefined) return 'CRM_TAG_ALREADY_ASSIGNED';
  await tx.query(
    'INSERT INTO customer_tag_links (user_id, tag_id, assigned_by) VALUES (?, ?, ?)',
    [customerId, tagId, actor.userId]
  );
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'CRM_TAG_ASSIGNED',
    entityType: 'crm',
    entityId: `customer:${customerId}`,
    before: null,
    after: { tagId, slug: tag.slug },
    ip: actor.ip,
  });
  return tagsNow(tx, customerId);
}

/**
 * Takes a tag off a customer, audited. The tag itself stays.
 *
 * @param tx - The write's transaction.
 * @param customerId - The customer.
 * @param tagId - The tag.
 * @param actor - Who writes.
 * @returns The customer's tags, or why not.
 */
export async function unassignTag(
  tx: TxQuery,
  customerId: string,
  tagId: number,
  actor: Actor
): Promise<CrmCustomerTags | CrmRefusal> {
  if (!(await lockCustomer(tx, customerId))) return 'CUSTOMER_NOT_FOUND';
  const [linked] = await tx.query<{ slug: string }>(
    'SELECT t.slug FROM customer_tag_links l JOIN crm_tags t ON t.id = l.tag_id WHERE l.user_id = ? AND l.tag_id = ? FOR UPDATE',
    [customerId, tagId]
  );
  if (linked === undefined) return 'CUSTOMER_TAG_LINK_NOT_FOUND';
  await tx.query(
    'DELETE FROM customer_tag_links WHERE user_id = ? AND tag_id = ?',
    [customerId, tagId]
  );
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'CRM_TAG_UNASSIGNED',
    entityType: 'crm',
    entityId: `customer:${customerId}`,
    before: { tagId, slug: linked.slug },
    after: null,
    ip: actor.ip,
  });
  return tagsNow(tx, customerId);
}
