/**
 * The maintenance mode of the store (FC 099 F1, K-100, T1.1–T1.3, T0.2). One row,
 * `store_maintenance (id = 1)`, holds the window: on or off, why, the public message, when it
 * started, when it ends and whether the panel or a deploy opened it.
 *
 * - The window counts only while it is on and its end is still ahead, so a forgotten one closes
 *   itself and never stays stuck.
 * - While it counts, every write outside a closed list answers 503 `STORE_MAINTENANCE` with
 *   `Retry-After`. The list keeps the webhooks, the sign-in and its recovery, the panel (but the
 *   sale and the return at the counter, which move stock) and the writes that sell nothing.
 * - The hook reads the row at most every five seconds and lets everything through when the read
 *   fails: a broken read must never stop a webhook.
 * - Opening a window stretches the reservations of the orders waiting for their payment, and the
 *   sweep of overdue orders waits until it ends (services/checkout.ts), so nobody loses an order
 *   because the store was closed. The preference already issued at Mercado Pago keeps its own
 *   expiry; a late payment follows the review of FC 086.
 *
 * @module
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type {
  MaintenanceState,
  PublicStatus,
} from '../../../../lib/account/maintenanceTypes';
import { problem, PROBLEM_TYPE } from '../lib/problem';
import { recordAudit } from './audit';
import type { Db, TxQuery } from './db';
import {
  BLOCKED_ADMIN_MUTATIONS,
  decideMaintenanceRequest,
  EXEMPT_MUTATIONS,
  isEffectivelyActive,
  type MaintenanceRecord,
} from './maintenanceGates';
import { enqueueMail } from './outbox';
import { privilegedUsers } from './paymentAlerts';

const MINUTE_MS = 60 * 1000;
/** The window a deploy opens, and the grace a stretched reservation keeps after any window. */
const DEPLOY_WINDOW_MINUTES = 15;
const GRACE_MS = 15 * MINUTE_MS;
/** How long the hook trusts its last read of the row (FC 099 T1.2: at most five seconds). */
const CACHE_MS = 5_000;

/** The words a deploy's window shows to the buyers. */
const DEPLOY_MESSAGE = {
  reason: 'Despliegue',
  es: 'Estamos actualizando la tienda. Vuelve en unos minutos.',
  en: 'We are updating the store. Please come back in a few minutes.',
} as const;

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Compares the `Authorization: Bearer …` of a deploy with `MAINTENANCE_DEPLOY_TOKEN` in constant
 * time. Without a configured token nothing matches (fail-closed).
 *
 * @param configured - The token of the environment, or null.
 * @param header - The `Authorization` header as received.
 * @returns Whether K of T1.3 holds.
 */
export function deployTokenMatches(
  configured: string | null,
  header: string | undefined
): boolean {
  if (configured === null) return false;
  const sent = /^Bearer (\S+)$/.exec(header ?? '')?.[1] ?? '';
  return timingSafeEqual(digest(sent), digest(configured));
}

/** The writes. */
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Whether a route keeps working during a window (T1.2 E). Reads go on always; the panel goes on
 * but for the sale and the return at the counter.
 *
 * @param method - The HTTP method.
 * @param url - The route as declared (`/v1/account/orders/:order_number/cancel`).
 * @returns True when the window does not stop it.
 */
function isExemptRoute(method: string, url: string): boolean {
  const route = `${method} ${url}`;
  if (!MUTATING.has(method) || EXEMPT_MUTATIONS.has(route)) return true;
  return url.startsWith('/v1/admin/') && !BLOCKED_ADMIN_MUTATIONS.has(route);
}

/** The store open: what a missing row or a failed read means. */
const OPEN: MaintenanceRecord = {
  active: false,
  reason: '',
  publicMessageEs: '',
  publicMessageEn: '',
  startedAt: null,
  endsAt: null,
  source: 'panel',
  updatedBy: null,
  updatedAt: null,
};

/** The columns of the row, with the name of who changed it last. */
interface Row {
  active: number | boolean;
  reason: string;
  public_message_es: string;
  public_message_en: string;
  started_at: Date | null;
  ends_at: Date | null;
  source: 'panel' | 'deploy';
  updated_by_name: string | null;
  updated_at: Date | null;
}

const dateOrNull = (value: Date | null) =>
  value === null ? null : new Date(value);

/**
 * Reads the window. `FOR UPDATE` when a transaction is about to change it.
 *
 * @param db - Database port, or the transaction of a change.
 * @param lock - Whether to lock the row.
 * @returns The window; the store open when the row is missing.
 */
export async function readMaintenance(
  db: TxQuery,
  lock = false
): Promise<MaintenanceRecord> {
  const [row] = lock
    ? await db.query<Row>(
        'SELECT m.active, m.reason, m.public_message_es, m.public_message_en, m.started_at, m.ends_at, m.source, u.full_name AS updated_by_name, m.updated_at FROM store_maintenance m LEFT JOIN users u ON u.id = m.updated_by WHERE m.id = 1 FOR UPDATE'
      )
    : await db.query<Row>(
        'SELECT m.active, m.reason, m.public_message_es, m.public_message_en, m.started_at, m.ends_at, m.source, u.full_name AS updated_by_name, m.updated_at FROM store_maintenance m LEFT JOIN users u ON u.id = m.updated_by WHERE m.id = 1'
      );
  if (row === undefined) return OPEN;
  return {
    active: Boolean(Number(row.active)),
    reason: row.reason,
    publicMessageEs: row.public_message_es,
    publicMessageEn: row.public_message_en,
    startedAt: dateOrNull(row.started_at),
    endsAt: dateOrNull(row.ends_at),
    source: row.source,
    updatedBy: row.updated_by_name,
    updatedAt: dateOrNull(row.updated_at),
  };
}

const isoOrNull = (value: Date | null) =>
  value === null ? null : value.toISOString();

/**
 * The window as the operations console shows it.
 *
 * @param record - The window.
 * @param now - Current time.
 * @returns The state, with `active` already judged against the clock.
 */
export function maintenanceStateOf(
  record: MaintenanceRecord,
  now: Date
): MaintenanceState {
  return {
    active: isEffectivelyActive(record, now),
    reason: record.reason,
    publicMessageEs: record.publicMessageEs,
    publicMessageEn: record.publicMessageEn,
    startedAt: isoOrNull(record.startedAt),
    endsAt: isoOrNull(record.endsAt),
    source: record.source,
    updatedBy: record.updatedBy,
    updatedAt: isoOrNull(record.updatedAt),
  };
}

/**
 * What any visitor may know (`GET /v1/status`): whether the store is in maintenance, until when
 * and its message. Never the reason, who changed it nor the payments mode.
 *
 * @param record - The window.
 * @param now - Current time.
 * @returns The public status; an open store has no end and no message.
 */
export function publicStatusOf(
  record: MaintenanceRecord,
  now: Date
): PublicStatus {
  const active = isEffectivelyActive(record, now);
  return {
    maintenance: {
      active,
      endsAt: active ? isoOrNull(record.endsAt) : null,
      message: active
        ? { es: record.publicMessageEs, en: record.publicMessageEn }
        : { es: '', en: '' },
    },
  };
}

/** Who changes the window, from where. */
interface Actor {
  userId: string | null;
  ip: string | null;
}

/** The window to write. */
interface Window {
  reason: string;
  publicMessageEs: string;
  publicMessageEn: string;
  minutes: number;
  source: 'panel' | 'deploy';
}

/**
 * Opens the window, and stretches the reservations of the orders waiting for their payment by its
 * length, at least until fifteen minutes after its end.
 */
async function openWindow(
  tx: TxQuery,
  window: Window,
  actor: Actor,
  now: Date
): Promise<Date> {
  const endsAt = new Date(now.getTime() + window.minutes * MINUTE_MS);
  await tx.query(
    'INSERT INTO store_maintenance (id, active, reason, public_message_es, public_message_en, started_at, ends_at, updated_by, source) VALUES (1, 1, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE active = 1, reason = VALUES(reason), public_message_es = VALUES(public_message_es), public_message_en = VALUES(public_message_en), started_at = VALUES(started_at), ends_at = VALUES(ends_at), updated_by = VALUES(updated_by), source = VALUES(source)',
    [
      window.reason,
      window.publicMessageEs,
      window.publicMessageEn,
      now,
      endsAt,
      actor.userId,
      window.source,
    ]
  );
  await tx.query(
    'UPDATE orders SET expires_at = GREATEST(DATE_ADD(expires_at, INTERVAL ? MINUTE), ?) WHERE status_id = 1 AND expires_at > ?',
    [window.minutes, new Date(endsAt.getTime() + GRACE_MS), now]
  );
  return endsAt;
}

/** Closes the window. */
async function closeWindow(
  tx: TxQuery,
  actor: Actor,
  source: 'panel' | 'deploy'
): Promise<void> {
  await tx.query(
    'UPDATE store_maintenance SET active = 0, updated_by = ?, source = ? WHERE id = 1',
    [actor.userId, source]
  );
}

/** Tells the owner and the administrators that the window opened or closed. */
async function alertMaintenance(
  tx: TxQuery,
  endsAt: Date | null
): Promise<void> {
  await Promise.all(
    (await privilegedUsers(tx)).map((userId) =>
      enqueueMail(
        tx,
        endsAt === null
          ? { type: 'MAINTENANCE_DISABLED', userId }
          : {
              type: 'MAINTENANCE_ENABLED',
              userId,
              endsAt: endsAt.toISOString(),
            }
      )
    )
  );
}

/**
 * Opens a window from the panel (T1.1 allowed): the row, the stretched reservations, the audit and
 * the notice to the owner and the administrators, in one transaction.
 *
 * @param tx - Transaction.
 * @param input - Why, the public message in both languages and the minutes (already valid).
 * @param actor - Who opens it.
 * @param now - Current time.
 * @returns When the window ends.
 */
export async function enableMaintenance(
  tx: TxQuery,
  input: {
    reason: string;
    publicMessageEs: string;
    publicMessageEn: string;
    durationMinutes: number;
  },
  actor: { userId: string; ip: string | null },
  now: Date
): Promise<Date> {
  const before = await readMaintenance(tx, true);
  const endsAt = await openWindow(
    tx,
    { ...input, minutes: input.durationMinutes, source: 'panel' },
    actor,
    now
  );
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'MAINTENANCE_ENABLED',
    entityType: 'maintenance',
    entityId: 'store',
    before: { active: isEffectivelyActive(before, now) },
    after: { active: true, endsAt: endsAt.toISOString() },
    ip: actor.ip,
  });
  await alertMaintenance(tx, endsAt);
  return endsAt;
}

/**
 * Closes the window from the panel (T1.1 allowed), whoever opened it, with its audit and notice.
 *
 * @param tx - Transaction.
 * @param actor - Who closes it.
 * @param now - Current time.
 */
export async function disableMaintenance(
  tx: TxQuery,
  actor: { userId: string; ip: string | null },
  now: Date
): Promise<void> {
  const before = await readMaintenance(tx, true);
  await closeWindow(tx, actor, 'panel');
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'MAINTENANCE_DISABLED',
    entityType: 'maintenance',
    entityId: 'store',
    before: { active: isEffectivelyActive(before, now) },
    after: { active: false },
    ip: actor.ip,
  });
  await alertMaintenance(tx, null);
}

/** The answer of the deploy's window. */
interface DeployOutcome {
  code: 'DEPLOY_MAINT_APPLIED' | 'MANUAL_MAINTENANCE_PRESERVED';
  endsAt: string | null;
}

/** T1.3 O = ⊥: the window of the panel stays as it is. */
const preserved = (current: MaintenanceRecord): DeployOutcome => ({
  code: 'MANUAL_MAINTENANCE_PRESERVED',
  endsAt: isoOrNull(current.endsAt),
});

/**
 * Opens the deploy's window of fifteen minutes (T1.3 O), unless a window of the panel counts: that
 * one is kept as it is.
 *
 * @param tx - Transaction.
 * @param ip - Address of the caller.
 * @param now - Current time.
 * @returns What was done, and when the window that counts ends.
 */
export async function startDeployMaintenance(
  tx: TxQuery,
  ip: string | null,
  now: Date
): Promise<DeployOutcome> {
  const current = await readMaintenance(tx, true);
  const manual =
    isEffectivelyActive(current, now) && current.source === 'panel';
  if (manual) return preserved(current);
  const endsAt = await openWindow(
    tx,
    {
      reason: DEPLOY_MESSAGE.reason,
      publicMessageEs: DEPLOY_MESSAGE.es,
      publicMessageEn: DEPLOY_MESSAGE.en,
      minutes: DEPLOY_WINDOW_MINUTES,
      source: 'deploy',
    },
    { userId: null, ip },
    now
  );
  await recordAudit(tx, {
    userId: null,
    action: 'MAINTENANCE_DEPLOY_STARTED',
    entityType: 'maintenance',
    entityId: 'store',
    before: { active: isEffectivelyActive(current, now) },
    after: { active: true, endsAt: endsAt.toISOString() },
    ip,
  });
  return { code: 'DEPLOY_MAINT_APPLIED', endsAt: endsAt.toISOString() };
}

/**
 * Closes the deploy's window (T1.3 O): only one a deploy opened; a window of the panel is kept.
 *
 * @param tx - Transaction.
 * @param ip - Address of the caller.
 * @param now - Current time.
 * @returns What was done.
 */
export async function endDeployMaintenance(
  tx: TxQuery,
  ip: string | null,
  now: Date
): Promise<DeployOutcome> {
  const current = await readMaintenance(tx, true);
  if (current.source !== 'deploy') return preserved(current);
  await closeWindow(tx, { userId: null, ip }, 'deploy');
  await recordAudit(tx, {
    userId: null,
    action: 'MAINTENANCE_DEPLOY_ENDED',
    entityType: 'maintenance',
    entityId: 'store',
    before: { active: isEffectivelyActive(current, now) },
    after: { active: false },
    ip,
  });
  return { code: 'DEPLOY_MAINT_APPLIED', endsAt: null };
}

/** The window as the hook and the public status read it, at most every five seconds. */
export interface MaintenanceWatch {
  /** The window, from the cache while it is fresh; the store open when the read fails. */
  current(): Promise<MaintenanceRecord>;
  /** Forgets the cache, after this instance changed the window. */
  invalidate(): void;
}

/**
 * Builds the cached reader of the window (T1.2: fail-open, cache of at most five seconds).
 *
 * @param db - Database port.
 * @param now - Clock.
 * @param onError - Told when a read fails; the read then counts as the store open.
 * @returns The reader.
 */
export function createMaintenanceWatch(
  db: Db,
  now: () => Date,
  onError: (error: unknown) => void = () => undefined
): MaintenanceWatch {
  let cached: { at: number; record: MaintenanceRecord } | null = null;
  return {
    async current() {
      const at = now().getTime();
      if (cached !== null && at >= cached.at && at - cached.at < CACHE_MS) {
        return cached.record;
      }
      let record = OPEN;
      try {
        record = await readMaintenance(db);
      } catch (error) {
        onError(error);
      }
      cached = { at, record };
      return record;
    },
    invalidate() {
      cached = null;
    },
  };
}

/**
 * The hook of T1.2: during a window, a write outside the closed list answers 503
 * `STORE_MAINTENANCE` with `Retry-After` and the public message; everything else goes on.
 *
 * @param watch - The cached reader of the window.
 * @param now - Clock.
 * @returns An `onRequest` hook.
 */
export function maintenanceGuard(watch: MaintenanceWatch, now: () => Date) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const url = request.routeOptions.url;
    if (url === undefined || isExemptRoute(request.method, url)) return;
    const record = await watch.current();
    const at = now();
    const verdict = decideMaintenanceRequest({
      active: isEffectivelyActive(record, at),
      mutating: true,
      exempt: false,
    });
    if (verdict === 'REQUEST_ALLOWED') return;
    const endsAt = record.endsAt as Date;
    const seconds = Math.max(
      1,
      Math.ceil((endsAt.getTime() - at.getTime()) / 1000)
    );
    return reply
      .code(503)
      .header('retry-after', String(seconds))
      .type(PROBLEM_TYPE)
      .send({
        ...problem(503, 'The store is under maintenance', verdict),
        endsAt: endsAt.toISOString(),
        messageEs: record.publicMessageEs,
        messageEn: record.publicMessageEn,
      });
  };
}
