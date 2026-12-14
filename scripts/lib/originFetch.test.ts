import { describe, expect, it, vi } from 'vitest';
import {
  decideOriginRoute,
  isValidPublicOriginIp,
  ORIGIN_TRANSPORT_EXITS,
  originFetch,
  type RunCurl,
} from './originFetch';

/** An IPv4 from its four octets, so no address is written as a literal. */
const ip = (...octets: number[]) => octets.join('.');

/** A documentation address (RFC 5737): public in shape, never a real server. */
const ORIGIN = ip(203, 0, 113, 9);
const HEALTH = 'https://apiv1.yekora.mx/health';
const MARK = '\n__YEKORA_HTTP_STATUS__';

/** A curl that ends with this exit code and prints this body and status. */
function curl(exitCode: number, body = '', status = 200) {
  return vi.fn<RunCurl>(async () => ({
    exitCode,
    stdout: exitCode === 0 ? `${body}${MARK}${status}` : '',
    stderr: exitCode === 0 ? '' : `curl: (${exitCode}) failed`,
  }));
}

/** The CDN road: a fetch that answers once. */
function cdn(body = '{"via":"cdn"}') {
  return vi.fn<typeof fetch>(async () => new Response(body));
}

describe('FC 104 T1.3 · ApiOriginRouteGate(O, R)', () => {
  it.each([
    [true, true, 'ORIGIN_ROUTE_USED'],
    [true, false, 'FALLBACK_TO_CDN'],
    [false, true, 'USE_CDN_DIRECT'],
    [false, false, 'USE_CDN_DIRECT'],
  ] as const)('O=%s R=%s → %s', (valid, reached, effect) => {
    expect(decideOriginRoute(valid, reached)).toBe(effect);
  });

  it('counts as transport failures exactly 7, 28, 35, 51 and 60', () => {
    expect([...ORIGIN_TRANSPORT_EXITS]).toEqual([7, 28, 35, 51, 60]);
  });
});

describe('isValidPublicOriginIp (FC 104 T1.3 O · A10)', () => {
  it.each([
    ORIGIN,
    ip(8, 8, 8, 8),
    ip(172, 32, 0, 1),
    ip(169, 255, 0, 1),
    ip(192, 169, 0, 1),
  ])('accepts the public %s', (ip) => {
    expect(isValidPublicOriginIp(ip)).toBe(true);
  });

  it.each([
    undefined,
    '',
    'apiv1.yekora.mx',
    '1.2.3',
    '1.2.3.4 ; rm -rf /',
    '::1',
    ip(0, 1, 2, 3),
    ip(10, 0, 0, 1),
    ip(127, 0, 0, 1),
    ip(169, 254, 1, 1),
    ip(172, 16, 0, 1),
    ip(172, 31, 255, 255),
    ip(192, 168, 1, 67),
  ])('refuses %s', (ip) => {
    expect(isValidPublicOriginIp(ip)).toBe(false);
  });
});

describe('originFetch (FC 104 T1.3 · T2.5)', () => {
  it('takes the origin road with --resolve, TLS checked and the request headers', async () => {
    const runCurl = curl(0, '{"status":"ok"}');
    const onRoute = vi.fn();
    const fetchImpl = cdn();
    const read = originFetch({
      originIp: ORIGIN,
      maxSeconds: 10,
      fetchImpl,
      runCurl,
      onRoute,
    });
    const answer = await read(HEALTH, {
      headers: { Accept: 'application/json' },
    });
    expect(answer.status).toBe(200);
    await expect(answer.json()).resolves.toEqual({ status: 'ok' });
    expect(fetchImpl).not.toHaveBeenCalled();
    const args = runCurl.mock.calls[0][0];
    expect(args).toEqual([
      '--silent',
      '--show-error',
      '--proto',
      '=https',
      '--connect-timeout',
      '5',
      '--max-time',
      '10',
      '--resolve',
      `apiv1.yekora.mx:443:${ORIGIN}`,
      '-H',
      'accept: application/json',
      '--write-out',
      `${MARK}%{http_code}`,
      HEALTH,
    ]);
    expect(args).not.toContain('-k');
    expect(args).not.toContain('--insecure');
    expect(onRoute).toHaveBeenCalledWith('ORIGIN_ROUTE_USED', '/health');
  });

  it('keeps the status the origin answered, a 404 or a 503 included', async () => {
    const read = originFetch({
      originIp: ORIGIN,
      maxSeconds: 15,
      runCurl: curl(0, '{"title":"Not Found"}', 404),
    });
    expect((await read(new URL(HEALTH))).status).toBe(404);
  });

  it('answers a 204 without a body', async () => {
    const read = originFetch({
      originIp: ORIGIN,
      maxSeconds: 15,
      runCurl: curl(0, '', 204),
    });
    const answer = await read(new Request(HEALTH));
    expect(answer.status).toBe(204);
    expect(answer.body).toBeNull();
  });

  it.each([...ORIGIN_TRANSPORT_EXITS])(
    'falls back to the CDN when curl exits %i, and never names the address',
    async (exitCode) => {
      const onRoute = vi.fn();
      const fetchImpl = cdn();
      const read = originFetch({
        originIp: ORIGIN,
        maxSeconds: 10,
        fetchImpl,
        runCurl: curl(exitCode),
        onRoute,
      });
      await expect((await read(HEALTH)).json()).resolves.toEqual({
        via: 'cdn',
      });
      expect(fetchImpl).toHaveBeenCalledWith(HEALTH, undefined);
      expect(onRoute).toHaveBeenCalledWith(
        'FALLBACK_TO_CDN',
        `/health (curl ${exitCode})`
      );
      expect(JSON.stringify(onRoute.mock.calls)).not.toContain(ORIGIN);
    }
  );

  it.each([undefined, '', ip(10, 0, 0, 1), 'not-an-ip'])(
    'goes straight to the CDN when the secret is %j',
    async (originIp) => {
      const runCurl = curl(0);
      const onRoute = vi.fn();
      const fetchImpl = cdn();
      const read = originFetch({
        originIp,
        maxSeconds: 10,
        fetchImpl,
        runCurl,
        onRoute,
      });
      await read(HEALTH);
      expect(runCurl).not.toHaveBeenCalled();
      expect(onRoute).toHaveBeenCalledWith('USE_CDN_DIRECT', '/health');
    }
  );

  it.each([
    HEALTH.replace('https:', 'http:'),
    'https://yekora.mx/version.txt',
    'http://127.0.0.1:3001/health',
  ])('never takes the origin road for %s', async (url) => {
    const runCurl = curl(0);
    const fetchImpl = cdn();
    const read = originFetch({
      originIp: ORIGIN,
      maxSeconds: 10,
      fetchImpl,
      runCurl,
    });
    await read(url);
    expect(runCurl).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('rejects with a system code on any other curl failure, so callers read the network', async () => {
    const read = originFetch({
      originIp: ORIGIN,
      maxSeconds: 10,
      runCurl: curl(56),
    });
    await expect(read(HEALTH)).rejects.toMatchObject({
      message: 'origin request failed (curl 56)',
      code: 'CURL_EXIT_56',
    });
  });

  it('rejects an answer without its status', async () => {
    const runCurl = vi.fn<RunCurl>(async () => ({
      exitCode: 0,
      stdout: 'no mark',
      stderr: '',
    }));
    const read = originFetch({ originIp: ORIGIN, maxSeconds: 10, runCurl });
    await expect(read(HEALTH)).rejects.toMatchObject({
      code: 'CURL_NO_STATUS',
    });
  });

  // The real /usr/bin/curl exists on the Ubuntu runners of the CI, not on every workstation.
  it.runIf(process.platform === 'linux')(
    'runs the real curl by default, as an argument list',
    async () => {
      // A documentation address never answers: the real curl times out (28) and the CDN answers.
      const fetchImpl = cdn();
      const read = originFetch({
        originIp: ORIGIN,
        maxSeconds: 1,
        fetchImpl,
      });
      const answer = await read(HEALTH);
      expect(answer.ok).toBe(true);
    },
    20_000
  );
});
