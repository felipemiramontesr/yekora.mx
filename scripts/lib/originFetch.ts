/**
 * The CI's road to apiv1.yekora.mx through its origin server (FC 104 F1 · T1.3), without touching
 * Hostinger's CDN: the CDN edges some GitHub runners land on drop the connection (run
 * 49198434630), while the origin answers. The name, TLS, SNI and certificate stay those of
 * `apiv1.yekora.mx`; only the address comes from the `APIV1_ORIGIN_IP` secret, through
 * `curl --resolve` run as an argument list (no shell, never `-k` or `--insecure`).
 *
 * When the secret is missing or not a public IPv4 the CI uses the CDN as before
 * (`USE_CDN_DIRECT`); when the origin cannot be reached or its TLS fails, the same request goes
 * through the CDN (`FALLBACK_TO_CDN`). The address is never printed: the logs say `origin` or `cdn`.
 *
 * @module
 */
import { execFile } from 'node:child_process';
import { isIPv4 } from 'node:net';

/** The only host whose requests may take the origin road. */
export const ORIGIN_HOST = 'apiv1.yekora.mx';

/**
 * curl exits that mean the origin was not reached or its TLS failed (T1.3 R): 7 could not
 * connect, 28 timed out, 35 TLS handshake, 51 and 60 the certificate did not verify.
 */
export const ORIGIN_TRANSPORT_EXITS: ReadonlySet<number> = new Set([
  7, 28, 35, 51, 60,
]);

/** How one request reaches the API (FC 104 T1.3). */
type OriginRouteCode =
  'ORIGIN_ROUTE_USED' | 'FALLBACK_TO_CDN' | 'USE_CDN_DIRECT';

/**
 * Decides the road of one request (FC 104 T1.3), judged in order.
 *
 * @param originValid - O: `APIV1_ORIGIN_IP` is a public IPv4.
 * @param originReached - R: curl through the origin ended without a transport or TLS failure.
 * @returns `ORIGIN_ROUTE_USED` when O ∧ R, otherwise the CDN road.
 */
export function decideOriginRoute(
  originValid: boolean,
  originReached: boolean
): OriginRouteCode {
  if (!originValid) return 'USE_CDN_DIRECT';
  if (!originReached) return 'FALLBACK_TO_CDN';
  return 'ORIGIN_ROUTE_USED';
}

/** Whether the first two octets fall in a private or reserved IPv4 block. */
function isReserved([a, b]: readonly number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

/**
 * Whether a value may be the origin's address (FC 104 T1.3 O · A10): a dotted IPv4 that is not
 * empty, loopback, private (RFC 1918), link-local or `0.0.0.0/8`.
 *
 * @param value - `APIV1_ORIGIN_IP`, as the runner hands it over.
 * @returns `true` only for a public IPv4.
 */
export function isValidPublicOriginIp(value: string | undefined): boolean {
  if (!value || !isIPv4(value)) return false;
  return !isReserved(value.split('.').map(Number));
}

/** The outcome of one curl: its exit code, what it printed and what it complained about. */
interface CurlRun {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Runs curl with an argument list, never a shell; injectable for tests. */
export type RunCurl = (args: readonly string[]) => Promise<CurlRun>;

/** Room for the largest catalog page with its products: 32 MiB. */
const MAX_BUFFER = 32 * 1024 * 1024;

/** curl of the Ubuntu runner, by its absolute path: never looked up through PATH. */
const CURL_BIN = '/usr/bin/curl';

/** The exit code of a finished curl: its own number, 1 when it could not run, 0 on success. */
function exitOf(error: Error | null): number {
  if (error === null) return 0;
  const { code } = error as { code?: unknown };
  return typeof code === 'number' ? code : 1;
}

/** The real curl. */
function realCurl(args: readonly string[]): Promise<CurlRun> {
  return new Promise((resolve) => {
    execFile(
      CURL_BIN,
      [...args],
      { maxBuffer: MAX_BUFFER, encoding: 'utf8' },
      (error, stdout, stderr) => {
        resolve({ exitCode: exitOf(error), stdout, stderr });
      }
    );
  });
}

/** What follows the body in curl's output, so the status can be told from it. */
const STATUS_MARK = '\n__YEKORA_HTTP_STATUS__';

/** The request headers as plain pairs; only what a GET to the API needs. */
function headerArgs(init: RequestInit | undefined): string[] {
  return [...new Headers(init?.headers).entries()].flatMap(([name, value]) => [
    '-H',
    `${name}: ${value}`,
  ]);
}

/** What the origin road needs. */
export interface OriginOptions {
  /** `APIV1_ORIGIN_IP`; the road is used only when it is a public IPv4. */
  originIp: string | undefined;
  /** curl's whole budget per request, in seconds. */
  maxSeconds: number;
  /** The CDN road: `fetch`. */
  fetchImpl?: typeof fetch;
  /** curl; the real one by default. */
  runCurl?: RunCurl;
  /** Hears which road each request took; never the address. */
  onRoute?: (code: OriginRouteCode, detail: string) => void;
}

/**
 * A `fetch` for the CI that takes the origin road to apiv1.yekora.mx when it can (FC 104 T1.3).
 * Any other host, a missing or invalid secret, and a transport or TLS failure of the origin go
 * through `fetchImpl` (the CDN). curl's other failures reject with a system code, so the callers
 * read them as the network.
 *
 * @param options - The secret, the budget, the CDN road and curl.
 * @returns A function with the shape of `fetch` for GET requests.
 */
export function originFetch({
  originIp,
  maxSeconds,
  fetchImpl = fetch,
  runCurl = realCurl,
  onRoute,
}: OriginOptions): typeof fetch {
  const valid = isValidPublicOriginIp(originIp);
  const routed = async (
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== ORIGIN_HOST || url.protocol !== 'https:') {
      return fetchImpl(input, init);
    }
    if (decideOriginRoute(valid, true) === 'USE_CDN_DIRECT') {
      onRoute?.('USE_CDN_DIRECT', url.pathname);
      return fetchImpl(input, init);
    }
    const run = await runCurl([
      '--silent',
      '--show-error',
      '--proto',
      '=https',
      '--connect-timeout',
      '5',
      '--max-time',
      String(maxSeconds),
      '--resolve',
      `${ORIGIN_HOST}:443:${originIp}`,
      ...headerArgs(init),
      '--write-out',
      `${STATUS_MARK}%{http_code}`,
      url.href,
    ]);
    const reached = !ORIGIN_TRANSPORT_EXITS.has(run.exitCode);
    if (decideOriginRoute(valid, reached) === 'FALLBACK_TO_CDN') {
      onRoute?.('FALLBACK_TO_CDN', `${url.pathname} (curl ${run.exitCode})`);
      return fetchImpl(input, init);
    }
    if (run.exitCode !== 0) {
      throw Object.assign(
        new Error(`origin request failed (curl ${run.exitCode})`),
        { code: `CURL_EXIT_${run.exitCode}` }
      );
    }
    const at = run.stdout.lastIndexOf(STATUS_MARK);
    const status = Number(run.stdout.slice(at + STATUS_MARK.length));
    if (at === -1 || !(status >= 200 && status <= 599)) {
      throw Object.assign(new Error('origin request without an HTTP status'), {
        code: 'CURL_NO_STATUS',
      });
    }
    onRoute?.('ORIGIN_ROUTE_USED', url.pathname);
    // A 204, 205 or 304 carries no body; Response refuses one.
    const body = [204, 205, 304].includes(status)
      ? null
      : run.stdout.slice(0, at);
    return new Response(body, { status });
  };
  return routed as typeof fetch;
}
