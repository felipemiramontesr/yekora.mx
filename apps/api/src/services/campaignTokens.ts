/**
 * The one-click unsubscribe token of the campaigns (FC 088 T0.2, T1.3, T2.3).
 *
 * Every campaign mail carries a link and a `List-Unsubscribe` header with a token that names the
 * account and when it was issued, never the e-mail: `v1.<userId>.<iat>.<mac>`. The mac is
 * HMAC-SHA256 under a key derived by HKDF-SHA256 from AUTH_SECRET with its own domain, so it
 * needs no new secret and cannot be confused with any other MAC of the API. It is compared in
 * constant time and lives {@link TOKEN_TTL_SECONDS}.
 *
 * The token is stateless on purpose: unsubscribing must work without a session and without a row
 * to look up, and doing it twice is harmless.
 *
 * @module
 */
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

/** The HKDF domain of the key: a new version gets a new domain. */
const DOMAIN = 'yekora:campaign-unsubscribe:v1';

/** How long a token unsubscribes: 90 days. */
const TOKEN_TTL_SECONDS = 90 * 24 * 60 * 60;

/** The shape of a token: version, account id, issue time in seconds and the base64url mac. */
const TOKEN = /^v1\.([0-9a-f-]{36})\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/;

/** Why a token does not unsubscribe (T1.3 S and F). */
type TokenRefusal = 'UNSUBSCRIBE_TOKEN_INVALID' | 'UNSUBSCRIBE_TOKEN_EXPIRED';

/** The key of the tokens, derived from AUTH_SECRET. */
function tokenKey(secret: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), DOMAIN, 32));
}

/** The mac of the signed part of a token. */
function macOf(secret: Buffer, signed: string): Buffer {
  return createHmac('sha256', tokenKey(secret)).update(signed, 'utf8').digest();
}

/**
 * Issues the unsubscribe token of one account.
 *
 * @param secret - AUTH_SECRET.
 * @param userId - The account the token unsubscribes.
 * @param now - When it is issued.
 * @returns The token, safe in a URL.
 */
export function issueUnsubscribeToken(
  secret: Buffer,
  userId: string,
  now: Date
): string {
  const signed = `v1.${userId}.${Math.floor(now.getTime() / 1000)}`;
  return `${signed}.${macOf(secret, signed).toString('base64url')}`;
}

/**
 * Reads an unsubscribe token (T1.3 in order S → F): a token that is malformed or whose mac does
 * not match is invalid; a genuine one older than 90 days has expired.
 *
 * @param secret - AUTH_SECRET.
 * @param token - What the request carried.
 * @param now - The current time.
 * @returns The account it unsubscribes, or why not.
 */
export function readUnsubscribeToken(
  secret: Buffer,
  token: string,
  now: Date
): { userId: string } | TokenRefusal {
  const parts = TOKEN.exec(token);
  if (parts === null) return 'UNSUBSCRIBE_TOKEN_INVALID';
  const [, userId, iat, mac] = parts;
  const expected = macOf(secret, `v1.${userId}.${iat}`);
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return 'UNSUBSCRIBE_TOKEN_INVALID';
  }
  if (now.getTime() / 1000 - Number(iat) > TOKEN_TTL_SECONDS) {
    return 'UNSUBSCRIBE_TOKEN_EXPIRED';
  }
  return { userId };
}
