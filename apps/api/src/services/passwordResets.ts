/**
 * Password reset links (FC 042 F1, T1.1, T1.2, T2.2, T2.3): the rows of `password_reset_tokens`
 * (migration 007) behind «¿Olvidaste tu contraseña?».
 *
 * A link carries 32 random bytes in hex; the row keeps only their SHA-256, so the database never
 * holds a working link. A link lasts {@link RESET_TTL_MS} and serves once. Changing the password
 * spends every open link of the account, ends every session of it and forgets every device it
 * remembered (T2.3, Enmienda 3), writes the audit entry and queues the confirmation mail, all in
 * one transaction.
 *
 * @module
 */
import { randomBytes } from 'node:crypto';
import { recordAudit } from './audit';
import { encryptTotpSecret, tokenHash } from './authCrypto';
import type { Db, Transactional, TxQuery } from './db';
import { enqueueMail } from './outbox';

/** How long a mailed link opens the reset form: 15 minutes (T2.2). */
const RESET_TTL_MS = 15 * 60_000;

/**
 * How long the link of an invitation to the staff lasts: 24 hours (FC 100 T0.1, O2). A person opens
 * an invitation when they can, not within minutes; it still serves once, and resending it spends
 * the previous one (T1.4). «¿Olvidaste tu contraseña?» keeps its 15 minutes.
 */
const INVITE_TTL_MS = 24 * 60 * 60_000;

/** A link still valid, with what the password policy needs to know about its account. */
interface LiveReset {
  /** Row of `password_reset_tokens`. */
  id: number;
  userId: string;
  email: string;
  fullName: string;
}

/**
 * Opens a reset link for an active account, in the caller's transaction.
 *
 * @param tx - Transaction that also queues the mail of the link.
 * @param userId - The account.
 * @param now - Current time.
 * @param ttlMs - How long the link lasts: {@link RESET_TTL_MS} unless an invitation asks for more.
 * @returns The token of the link (64 hex characters); only its hash is stored.
 */
async function openReset(
  tx: TxQuery,
  userId: string,
  now: Date,
  ttlMs: number = RESET_TTL_MS
): Promise<string> {
  const token = randomBytes(32).toString('hex');
  await tx.query(
    'INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)',
    [userId, tokenHash(token), new Date(now.getTime() + ttlMs)]
  );
  return token;
}

/**
 * Opens the 24-hour link of an invitation to the staff and queues its own mail, `STAFF_INVITED`,
 * in the caller's transaction (FC 100 T0.1, T2.1): never the mail of «¿Olvidaste tu contraseña?».
 * The mail names the roles given and tells a new account from one that already had a password.
 *
 * @param tx - Transaction of the invitation.
 * @param input - The account, its staff roles, whether it existed before, the outbox key and the clock.
 */
export async function mailStaffInvite(
  tx: TxQuery,
  input: {
    userId: string;
    roles: readonly string[];
    existing: boolean;
    totpKey: Buffer;
    now: Date;
  }
): Promise<void> {
  const token = await openReset(tx, input.userId, input.now, INVITE_TTL_MS);
  await enqueueMail(tx, {
    type: 'STAFF_INVITED',
    userId: input.userId,
    token: encryptTotpSecret(
      input.totpKey,
      input.userId,
      Buffer.from(token, 'utf8')
    ),
    roles: input.roles.filter((role) => role !== 'customer'),
    existing: input.existing,
  });
}

/**
 * Spends every open link of an account (FC 100 T1.4): a resent invitation leaves only the newest
 * link working, so a mail forwarded or left in an old inbox stops opening anything.
 *
 * @param tx - Transaction of the resend.
 * @param userId - The account.
 * @param now - Current time, kept as the moment the links were spent.
 */
export async function spendOpenLinks(
  tx: TxQuery,
  userId: string,
  now: Date
): Promise<void> {
  await tx.query(
    'UPDATE password_reset_tokens SET consumed_at = ? WHERE user_id = ? AND consumed_at IS NULL',
    [now, userId]
  );
}

/**
 * Opens a reset link and queues its mail, in the caller's transaction, so the link and its mail
 * commit together or neither does (FC 042 T2.4). FC 044 T2.2 reuses it to hand a new privileged
 * account its only way in.
 *
 * @param tx - Transaction of the change that needs the link.
 * @param userId - The account.
 * @param totpKey - TOTP_ENCRYPTION_KEY: the token waits encrypted in the outbox.
 * @param now - Current time.
 */
export async function mailResetLink(
  tx: TxQuery,
  userId: string,
  totpKey: Buffer,
  now: Date
): Promise<void> {
  const token = await openReset(tx, userId, now);
  await enqueueMail(tx, {
    type: 'PASSWORD_RESET',
    userId,
    token: encryptTotpSecret(totpKey, userId, Buffer.from(token, 'utf8')),
  });
}

/**
 * The work of a link for an e-mail without an account (T2.1, «hash simulado»): a token, its
 * SHA-256 and the ciphertext its mail would carry, computed and thrown away, so both paths of
 * `forgot-password` spend the same cryptographic work before the same least time.
 *
 * @param totpKey - TOTP_ENCRYPTION_KEY, as for a real link.
 * @returns The ciphertext a real link's mail would carry (`v1:…`); nothing is stored.
 */
export function decoyReset(totpKey: Buffer): string {
  const token = randomBytes(32).toString('hex');
  // The hash a real link stores stands in for the user id the real ciphertext is bound to.
  return encryptTotpSecret(
    totpKey,
    tokenHash(token),
    Buffer.from(token, 'utf8')
  );
}

/**
 * The link behind a token, while it is unspent, unexpired and its account active.
 *
 * @param db - Database port.
 * @param token - Token of the mailed link.
 * @param now - Current time.
 * @returns The link, or null.
 */
export async function liveReset(
  db: Db,
  token: string,
  now: Date
): Promise<LiveReset | null> {
  const [row] = await db.query<{
    id: number;
    user_id: string;
    email: string;
    full_name: string;
  }>(
    'SELECT t.id, t.user_id, u.email, u.full_name FROM password_reset_tokens t JOIN users u ON u.id = t.user_id AND u.is_active = 1 WHERE t.token_hash = ? AND t.consumed_at IS NULL AND t.expires_at > ?',
    [tokenHash(token), now]
  );
  return row
    ? {
        id: Number(row.id),
        userId: row.user_id,
        email: row.email,
        fullName: row.full_name,
      }
    : null;
}

/**
 * Sets the new password through a live link (T2.3): spends this link (only if still unspent, so
 * two submissions never both win) and every other open link of the account, ends all its
 * sessions, forgets all its remembered devices, audits the change without personal data and
 * queues the confirmation mail.
 *
 * @param db - Database with transactions.
 * @param reset - The link, as {@link liveReset} found it.
 * @param passwordHash - Argon2id hash of the new password.
 * @param now - Current time.
 * @param ip - Client address, for the audit entry.
 * @returns False when the link was spent in the meantime; nothing changed then.
 */
export function completeReset(
  db: Transactional,
  reset: LiveReset,
  passwordHash: string,
  now: Date,
  ip: string | null
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const spent: unknown = await tx.query(
      'UPDATE password_reset_tokens SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL',
      [now, reset.id]
    );
    if ((spent as { affectedRows: number }).affectedRows !== 1) return false;
    await tx.query('UPDATE users SET password_hash = ? WHERE id = ?', [
      passwordHash,
      reset.userId,
    ]);
    await tx.query(
      'UPDATE password_reset_tokens SET consumed_at = ? WHERE user_id = ? AND consumed_at IS NULL',
      [now, reset.userId]
    );
    await tx.query('DELETE FROM user_sessions WHERE user_id = ?', [
      reset.userId,
    ]);
    // Enmienda 3: a remembered device stands in for the mailed code (FC 028 E2), so whoever
    // knew the old password on one would keep that shortcut; the next sign-in asks for the code.
    await tx.query('DELETE FROM user_trusted_devices WHERE user_id = ?', [
      reset.userId,
    ]);
    await recordAudit(tx, {
      userId: reset.userId,
      action: 'PASSWORD_RESET',
      entityType: 'users',
      entityId: reset.userId,
      before: null,
      after: { sessionsRevoked: true },
      ip,
    });
    await enqueueMail(tx, { type: 'PASSWORD_CHANGED', userId: reset.userId });
    return true;
  });
}
