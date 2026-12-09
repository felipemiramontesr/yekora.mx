/**
 * The one door through which staff may read the orders of a deleted account (FC 095 T1.2, reused by
 * FC 096 T1.1 on the returns board, the invoice queue and the invoice files): the gate decides, and
 * a granted reading is traced in the audit log without personal data.
 *
 * @module
 */
import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { evaluateBlockedOrderAccess } from '../lib/retentionGates';
import { recordAudit } from './audit';
import type { Db } from './db';
import type { SessionUser } from './identity';

/** What each refusal of the blocked-order gate answers; whoever may not read says nothing more. */
const BLOCKED_REFUSALS = {
  BLOCKED_ACCESS_FORBIDDEN: [403, 'Not allowed'],
  BLOCKED_ORDER_HIDDEN: [404, 'Not found'],
  BLOCKED_ACCESS_REASON_REQUIRED: [400, 'A legal reason is required'],
} as const;

/**
 * Judges a request that wants to read blocked orders and, when it may, traces it.
 *
 * @param db - Database port.
 * @param request - The request, whose session names the reader.
 * @param asked - What it sent: the flag and the reason.
 * @param entityId - `*` for a list, the order number for one order.
 * @returns Null when the reading is allowed and traced, or the refusal to send.
 */
export async function judgeBlockedAccess(
  db: Db,
  request: FastifyRequest,
  asked: { includeBlocked?: '1'; accessReason?: string },
  entityId: string
): Promise<readonly [number, string, string] | null> {
  const user = request.user as SessionUser;
  const verdict = evaluateBlockedOrderAccess({
    hasRetentionPerm: user.permissions.includes('orders:retention'),
    includeBlocked: asked.includeBlocked === '1',
    accessReason: asked.accessReason,
  });
  if (!verdict.allowed) {
    const [status, title] =
      BLOCKED_REFUSALS[verdict.code as keyof typeof BLOCKED_REFUSALS];
    return [status, title, verdict.code];
  }
  const reason = (asked.accessReason as string).trim();
  await recordAudit(db, {
    userId: user.userId,
    action: 'BLOCKED_ORDER_ACCESSED',
    entityType: 'orders',
    entityId,
    before: null,
    // The reason is free text and may carry a name: the log keeps only that one was given, how long
    // it was and its fingerprint, which proves what was said if it is ever disputed.
    after: {
      reasonLength: reason.length,
      reasonSha256: createHash('sha256').update(reason).digest('hex'),
    },
    ip: request.ip,
  });
  return null;
}

/** The verdict of {@link judgeBlockedReading}: whether blocked orders are read, or the refusal. */
interface BlockedReading {
  /** True only when the staff asked for blocked orders and the gate let them. */
  include: boolean;
  /** The refusal to send, or null. */
  refused: readonly [number, string, string] | null;
}

/**
 * The shape every staff reading shares (FC 096): without `includeBlocked=1` blocked orders stay
 * out and nothing is traced; with it the gate judges and traces the reading.
 *
 * @param db - Database port.
 * @param request - The request, whose session names the reader.
 * @param asked - The flag and the reason as sent.
 * @param entityId - `*` for a list, the order number for one order.
 * @returns Whether to include blocked orders, or the refusal.
 */
export async function judgeBlockedReading(
  db: Db,
  request: FastifyRequest,
  asked: { includeBlocked?: '1'; accessReason?: string },
  entityId: string
): Promise<BlockedReading> {
  if (asked.includeBlocked !== '1') return { include: false, refused: null };
  const refused = await judgeBlockedAccess(db, request, asked, entityId);
  return { include: refused === null, refused };
}
