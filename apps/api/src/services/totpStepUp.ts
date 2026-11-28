/**
 * The second factor asked again for one delicate action (FC 075, K-75 second part, T1.3): having
 * a session is not enough, the person types the code of their authenticator for that action. The
 * code is never stored.
 *
 * @module
 */
import type { AuthSecrets } from '../config';
import { codeHash, decryptTotpSecret, verifyTotp } from './authCrypto';
import type { Db, TxQuery } from './db';
import { totpOf, useBackupCode } from './identity';
import { decideStepUp, type StepUpCode } from './paymentGates';

/**
 * Checks the code a signed-in person typed for a delicate action.
 *
 * @param db - Database port, or the transaction of the action.
 * @param check - The person, the code as typed, TOTP_ENCRYPTION_KEY and the clock.
 * @returns The row of T1.3; the session is the one the guard already accepted.
 */
export async function verifyStepUpTotp(
  db: TxQuery,
  check: { userId: string; code: string; totpKey: Buffer; now: Date }
): Promise<StepUpCode> {
  const stored = await totpOf(db, check.userId);
  if (!stored?.enabled) {
    return decideStepUp({ active: true, enrolled: false, valid: false });
  }
  const secret = decryptTotpSecret(
    check.totpKey,
    check.userId,
    stored.encrypted
  );
  return decideStepUp({
    active: true,
    enrolled: true,
    valid: verifyTotp(secret, check.code, check.now),
  });
}

/**
 * The second factor of a delicate action on one's own account: six digits of the authenticator, or
 * a backup code, which is spent here (FC 079 T1.4, FC 080 T1.3b).
 *
 * @param tx - Transaction of the action, so a refused action does not spend the code.
 * @param check - The account, the code as typed, its sealed secret, the identity keys and the clock.
 * @returns Whether the code passes.
 */
export async function verifySecondFactor(
  tx: TxQuery,
  check: {
    userId: string;
    code: string;
    encrypted: string;
    auth: AuthSecrets;
    now: Date;
  }
): Promise<boolean> {
  const { userId, code, auth, now } = check;
  return code.length === 6
    ? verifyTotp(
        decryptTotpSecret(auth.totpKey, userId, check.encrypted),
        code,
        now
      )
    : useBackupCode(tx as Db, userId, codeHash(auth.secret, code), now);
}
