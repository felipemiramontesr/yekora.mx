/**
 * FC 107 T2.2 evidence: the App's JWT is a standard RS256 signed by node:crypto, the
 * installation token is cached and renewed five minutes before it expires, and no failure
 * carries the key, the JWT or a token.
 */
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  type GitHubAppCredentials,
  installationToken,
  isRepository,
} from './githubApp';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const credentials: GitHubAppCredentials = {
  appId: '6272922',
  installationId: '194225266',
  privateKey: privateKey.export({ type: 'pkcs1', format: 'pem' }).toString(),
  repository: 'owner/repo',
};
const NOW = Date.parse('2026-12-17T20:00:00Z');

const decode = (part: string) =>
  JSON.parse(Buffer.from(part, 'base64url').toString()) as Record<
    string,
    unknown
  >;

describe('the App JWT (FC 107 T2.2)', () => {
  it('signs RS256 with the App id as issuer, from a minute ago for nine minutes', async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json(
        { token: 't', expires_at: '2026-12-17T21:00:00Z' },
        { status: 201 }
      )
    );
    await installationToken(credentials, fetchImpl, () => NOW)();
    const init = (
      fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    )[1];
    const bearer = (init.headers as Record<string, string>).Authorization;
    const [header, payload, signature] = bearer
      .slice('Bearer '.length)
      .split('.');
    expect(decode(header)).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(decode(payload)).toEqual({
      iat: NOW / 1000 - 60,
      exp: NOW / 1000 + 540,
      iss: '6272922',
    });
    const valid = createVerify('RSA-SHA256')
      .update(`${header}.${payload}`)
      .verify(publicKey, signature, 'base64url');
    expect(valid).toBe(true);
  });
});

describe('isRepository (FC 107 A10)', () => {
  it.each([
    ['owner/repo', true],
    ['Owner_1/repo.name-2', true],
    ['owner/..', false],
    ['../repo', false],
    ['owner', false],
    ['owner/repo/x', false],
    ['https://x/owner/repo', false],
  ])('%s → %s', (value, expected) => {
    expect(isRepository(value)).toBe(expected);
  });
});

describe('installationToken (FC 107 T2.2)', () => {
  const issued = (token: string, expiresAt: string) =>
    new Response(JSON.stringify({ token, expires_at: expiresAt }), {
      status: 201,
    });

  it('trades the JWT for a token of this installation and caches it until 5 minutes before it expires', async () => {
    let now = NOW;
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(issued('ghs_first', '2026-12-17T21:00:00Z'))
      .mockResolvedValueOnce(issued('ghs_second', '2026-12-17T22:00:00Z'));
    const token = installationToken(credentials, fetchImpl, () => now);

    await expect(token()).resolves.toBe('ghs_first');
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      'https://api.github.com/app/installations/194225266/access_tokens'
    );
    expect(init?.method).toBe('POST');
    expect(
      String((init?.headers as Record<string, string>).Authorization)
    ).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(init?.signal).toBeInstanceOf(AbortSignal);

    now = Date.parse('2026-12-17T20:54:59Z');
    await expect(token()).resolves.toBe('ghs_first');
    expect(fetchImpl).toHaveBeenCalledOnce();

    now = Date.parse('2026-12-17T20:55:00Z');
    await expect(token()).resolves.toBe('ghs_second');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      'a refusal',
      new Response('{"message":"Bad credentials"}', { status: 401 }),
    ],
    ['a body that is not JSON', new Response('oops', { status: 201 })],
    [
      'no token',
      new Response(JSON.stringify({ expires_at: '2026-12-17T21:00:00Z' }), {
        status: 201,
      }),
    ],
    [
      'no expiry',
      new Response(JSON.stringify({ token: 'ghs_x' }), { status: 201 }),
    ],
    ['an expiry that is not a date', issued('ghs_x', 'soon')],
  ])(
    'fails with GITHUB_APP_TOKEN_FAILED on %s, carrying no secret',
    async (_case, answer) => {
      const token = installationToken(
        credentials,
        async () => answer,
        () => NOW
      );
      const error = (await token().catch((caught: unknown) => caught)) as Error;
      expect(error.message).toMatch(
        /^GITHUB_APP_TOKEN_FAILED: GitHub answered \d+$/
      );
      expect(error.message).not.toContain('ghs_');
      expect(error.message).not.toContain('PRIVATE KEY');
    }
  );

  it('uses the real fetch by default', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(issued('ghs_default', '2026-12-17T21:00:00Z'));
    await expect(installationToken(credentials)()).resolves.toBe('ghs_default');
    fetchSpy.mockRestore();
  });
});
