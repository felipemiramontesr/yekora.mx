/**
 * The API's own GitHub identity (FC 107, T0.2, T2.2): the GitHub App `yekora-catalog-publisher`,
 * installed on this repository only, with `Actions`, `Contents` and `Commit statuses` and no
 * access to workflows. Rulesets keep it off `main` and `api-release`; it writes the catalog
 * snapshot to `catalog-data`, the commit status `yekora/api-release` and the deploy dispatch.
 *
 * The App proves itself with a JWT signed RS256 by its private key (node:crypto, no library)
 * and trades it for an installation token that lasts one hour; the token is cached and renewed
 * five minutes before it expires. Neither the key, the JWT nor the token is ever logged or
 * placed in an error message.
 *
 * @module
 */
import { createPrivateKey, createSign } from 'node:crypto';

/** The only host the API talks to for GitHub (A10). */
export const GITHUB_API = 'https://api.github.com';

/** Headers of every call to the GitHub REST API. */
export const GITHUB_HEADERS = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'yekora-api',
} as const;

/** How long GitHub may take to answer one call. */
export const GITHUB_TIMEOUT_MS = 10_000;

/** A token is renewed this long before it expires. */
const RENEW_MARGIN_MS = 5 * 60_000;

/** `owner/name`: letters, digits, `_`, `.` and `-` on each side; never a path, query or URL. */
const REPOSITORY_SYNTAX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** The PEM labels a GitHub App key may come in: PKCS#1 (GitHub's own download) or PKCS#8. */
const PEM_LABELS = ['RSA PRIVATE KEY', 'PRIVATE KEY'] as const;

/** Base64 alphabet of a PEM body, padding included. */
const BASE64_BODY = /^[A-Za-z0-9+/]+={0,2}$/;

/** What the API needs to act as the App. */
export interface GitHubAppCredentials {
  /** The App's numeric id (GITHUB_APP_ID). */
  appId: string;
  /** The installation on this repository (GITHUB_APP_INSTALLATION_ID). */
  installationId: string;
  /** The private key in canonical PEM form (GITHUB_APP_PRIVATE_KEY, normalized). */
  privateKey: string;
  /** This repository as `owner/name` (GITHUB_REPOSITORY). */
  repository: string;
}

/** Hands out a valid installation token, asking GitHub only when the cached one runs out. */
export type InstallationToken = () => Promise<string>;

/**
 * Whether a value names a repository as `owner/name`, with no `..`, query, fragment or scheme,
 * so it can only ever form a path under {@link GITHUB_API}.
 *
 * @param value - Usually GITHUB_REPOSITORY.
 */
export function isRepository(value: string): boolean {
  return REPOSITORY_SYNTAX.test(value) && !value.includes('..');
}

/**
 * Rebuilds a private key into canonical PEM, whatever way it was pasted (T2.2): with real line
 * breaks, with `\n` written out, or on one line with spaces where the breaks were (Hostinger's
 * one-line field). The header and footer must name the same label; the body must be plain
 * base64 once its spaces are gone; it is then wrapped at 64 characters and parsed by node:crypto.
 *
 * @param value - The pasted key.
 * @returns The key in canonical PEM, ending with a line break.
 * @throws When it is not a usable RSA key. The message never repeats any part of the value.
 */
export function normalizePrivateKey(value: string): string {
  const text = value.replaceAll(String.raw`\n`, '\n').trim();
  const label = PEM_LABELS.find(
    (name) =>
      text.startsWith(`-----BEGIN ${name}-----`) &&
      text.endsWith(`-----END ${name}-----`)
  );
  if (label === undefined) {
    throw new Error('GITHUB_APP_PRIVATE_KEY is not a PEM private key');
  }
  const header = `-----BEGIN ${label}-----`;
  const body = text
    .slice(header.length, text.length - `-----END ${label}-----`.length)
    .replaceAll(/\s/g, '');
  if (!BASE64_BODY.test(body)) {
    throw new Error('GITHUB_APP_PRIVATE_KEY has a malformed body');
  }
  const lines = body.match(/.{1,64}/g) as string[];
  const pem = `${header}\n${lines.join('\n')}\n-----END ${label}-----\n`;
  if (keyType(pem) !== 'rsa') {
    throw new Error('GITHUB_APP_PRIVATE_KEY is not a usable RSA key');
  }
  return pem;
}

/** The type of a PEM private key as node:crypto reads it, or null when it cannot read it. */
function keyType(pem: string): string | null {
  try {
    return String(createPrivateKey(pem).asymmetricKeyType);
  } catch {
    return null;
  }
}

/** One part of a JWT: JSON in base64url. */
function part(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/**
 * The App's JWT (RS256): valid from one minute ago, for nine minutes, under GitHub's ten.
 *
 * @param credentials - The App.
 * @param nowMs - The clock, in milliseconds.
 * @returns The signed JWT.
 */
function appJwt(credentials: GitHubAppCredentials, nowMs: number): string {
  const now = Math.floor(nowMs / 1000);
  const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({
    iat: now - 60,
    exp: now + 540,
    iss: credentials.appId,
  })}`;
  const signature = createSign('RSA-SHA256')
    .update(unsigned)
    .sign(credentials.privateKey, 'base64url');
  return `${unsigned}.${signature}`;
}

/**
 * The installation token of the App, cached until five minutes before it expires.
 *
 * @param credentials - The App.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @param now - The clock, in milliseconds.
 * @returns A function that resolves to a valid token.
 * @throws (from the function) `GITHUB_APP_TOKEN_FAILED` with GitHub's status when no token
 *   was issued; never the key, the JWT or a token.
 */
export function installationToken(
  credentials: GitHubAppCredentials,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now
): InstallationToken {
  let cached: { token: string; renewAt: number } | null = null;
  return async () => {
    if (cached && now() < cached.renewAt) return cached.token;
    const answer = await fetchImpl(
      `${GITHUB_API}/app/installations/${encodeURIComponent(credentials.installationId)}/access_tokens`,
      {
        method: 'POST',
        headers: {
          ...GITHUB_HEADERS,
          Authorization: `Bearer ${appJwt(credentials, now())}`,
        },
        signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
      }
    );
    const body = (await answer.json().catch(() => null)) as {
      token?: unknown;
      expires_at?: unknown;
    } | null;
    const expiresAt =
      typeof body?.expires_at === 'string'
        ? Date.parse(body.expires_at)
        : Number.NaN;
    if (
      answer.status !== 201 ||
      typeof body?.token !== 'string' ||
      Number.isNaN(expiresAt)
    ) {
      throw new Error(
        `GITHUB_APP_TOKEN_FAILED: GitHub answered ${answer.status}`
      );
    }
    cached = { token: body.token, renewAt: expiresAt - RENEW_MARGIN_MS };
    return body.token;
  };
}
