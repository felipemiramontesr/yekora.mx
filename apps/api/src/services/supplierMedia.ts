/**
 * Brings a photo from a supplier's link (FC 115, K-118), so the console can crop it. It stores
 * nothing: the crop is uploaded later through services/media.ts, like any other photo.
 *
 * The link is whatever a person pastes, so each connection is closed to our own side (OWASP A10):
 * - the address is judged by lib/catalog/supplierMediaTypes.ts before any network, and again for
 *   every redirect (at most {@link MAX_REDIRECTS});
 * - the host is resolved once, every address must be public and none may be ours, and the socket
 *   is then pinned to the address that was judged: a second DNS answer is never asked for. Our own
 *   addresses are resolved at run time, and neither written in the code nor logged; when they
 *   cannot be read, nothing is brought;
 * - nothing of Yēkora travels: no cookie, no authorization, one fixed User-Agent;
 * - at most {@link MAX_CONCURRENT_SUPPLIER_FETCHES} at a time, {@link TIMEOUT_MS} for everything,
 *   and the download is cut at its cap.
 *
 * Any failure of the network, a blocked address included, is the same opaque
 * `MEDIA_SUPPLIER_FETCH_FAILED`, so the answer never tells what is behind an address; the cause
 * stays in `outcome`, which only goes to the audit trail.
 *
 * @module
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { z } from 'zod';
import type { SafeImageType } from '../../../../lib/catalog/adminTypes';
import {
  canonicalizeIp,
  judgeSupplierMediaResponse,
  judgeSupplierUrl,
  MAX_SUPPLIER_BYTES,
  MAX_SUPPLIER_PHOTOS,
  parseSupplierInputUrl,
  shouldAppendShopifyWidth,
  SUPPLIER_THUMBNAIL_WIDTH,
  validateSupplierUrlTarget,
} from '../../../../lib/catalog/supplierMediaTypes';
import { probeImage } from './imageProbe';

/** Downloads at the same time in this process; one more is refused at once. */
const MAX_CONCURRENT_SUPPLIER_FETCHES = 4;

/** Redirects followed, each one judged again. */
const MAX_REDIRECTS = 2;

/** Time for everything one request does: DNS, redirects and the download. */
const TIMEOUT_MS = 8000;

/** Largest product JSON read: 512 KB. */
const MAX_JSON_BYTES = 524_288;

/** Photos of a product looked at before choosing the first ones allowed. */
const MAX_PHOTOS_READ = 50;

/** Largest side of a photo, in pixels. */
const MAX_SIDE_PX = 8000;

/** How long our own addresses are remembered. */
const OWN_IPS_TTL_MS = 60_000;

/** Our own hosts: a link that resolves to either one is refused. */
const OWN_HOSTS = ['yekora.mx', 'apiv1.yekora.mx'] as const;

/** The only thing a supplier learns about who asks. */
const USER_AGENT = 'YekoraCatalogFetcher/1.0';

/** Every address of a host name; rejects when the name does not resolve. */
type DnsLookupPort = (hostname: string) => Promise<string[]>;

/** One GET to an address that was already judged. */
interface SupplierRequest {
  /** What to ask for; its host is the name of the TLS certificate. */
  url: URL;
  /** The judged address the socket is pinned to. */
  address: string;
  /** Family of that address. */
  family: 4 | 6;
  /** The Accept header. */
  accept: string;
  /** Cap of the body; the download stops when it is passed. */
  maxBytes: number;
  /** Stops the request when the time is over. */
  signal: AbortSignal;
}

/** What came back: the body only of a 200 within the cap. */
interface SupplierResponse {
  /** HTTP status. */
  status: number;
  /** The Location header, if any. */
  location: string | null;
  /** Bytes received; more than the cap when the download was cut. */
  size: number;
  /** The body, empty when it was cut or the status was not 200. */
  bytes: Buffer;
}

/** Sends one GET and never follows a redirect; rejects when the connection fails. */
type SupplierFetchPort = (target: SupplierRequest) => Promise<SupplierResponse>;

/** What the service asks of the outside, so the tests never touch the network. */
interface SupplierPorts {
  /** The resolver. */
  lookup?: DnsLookupPort;
  /** The GET. */
  get?: SupplierFetchPort;
  /** The clock, in milliseconds. */
  now?: () => number;
}

/** Every code of a refusal. */
type SupplierRefusal =
  | 'MEDIA_SUPPLIER_URL_INVALID'
  | 'MEDIA_SUPPLIER_HOST_FORBIDDEN'
  | 'MEDIA_SUPPLIER_TOO_LARGE'
  | 'MEDIA_UNSAFE_TYPE'
  | 'MEDIA_SUPPLIER_BUSY'
  | 'MEDIA_SUPPLIER_FETCH_FAILED';

/** What the audit trail keeps of one request: never the query, an address nor a person. */
interface SupplierTrace {
  /** Host that was asked for; null when the link was not an address. */
  host: string | null;
  /** The real cause, also when the answer hides it. */
  outcome: string;
  /** Bytes of the final download. */
  bytes: number;
}

/** What a request gave, or the code of its refusal; with its trace either way. */
type SupplierResult<T> = { trace: SupplierTrace } & (
  { ok: true; data: T } | { ok: false; code: SupplierRefusal }
);

/** One photo a link offers. */
interface SupplierPhoto {
  /** Address to ask {@link SupplierMedia.fetchSupplierImage} for. */
  url: string;
  /** The text the supplier gave it. */
  alt: string | null;
}

/** A downloaded photo, with the type its bytes say. */
interface SupplierImage {
  /** Type of the signature, not of the supplier's header. */
  type: SafeImageType;
  /** The photo. */
  bytes: Buffer;
}

/** The two things the console asks of a supplier's link. */
export interface SupplierMedia {
  /** The photos of a link: itself when it is an image, or those of a Shopify product. */
  listSupplierPhotos(rawUrl: string): Promise<SupplierResult<SupplierPhoto[]>>;
  /** Downloads one photo, as a thumbnail when a width is given and its server can resize. */
  fetchSupplierImage(
    rawUrl: string,
    width?: typeof SUPPLIER_THUMBNAIL_WIDTH
  ): Promise<SupplierResult<SupplierImage>>;
}

/** The part of Shopify's public product JSON that is read. */
const shopifyProduct = z.object({
  product: z.object({
    images: z.array(z.object({ src: z.string(), alt: z.string().nullish() })),
  }),
});

/** A refusal on its way out: the code for the person, the cause for the trail. */
class SupplierFailure extends Error {
  constructor(
    readonly code: SupplierRefusal,
    readonly outcome: string,
    readonly bytes = 0
  ) {
    super(code);
  }
}

/** The opaque failure, with its cause. */
const unreachable = (outcome: string) =>
  new SupplierFailure('MEDIA_SUPPLIER_FETCH_FAILED', outcome);

/** The outcome that names a refusal which hides nothing: `url_invalid`, `unsafe_type`… */
const outcomeOf = (code: string) =>
  code.replace(/^MEDIA_(?:SUPPLIER_)?/, '').toLowerCase();

/** The system's resolver: every address, IPv4 and IPv6. */
const systemLookup: DnsLookupPort = async (hostname) =>
  (await dnsLookup(hostname, { all: true })).map(({ address }) => address);

/** The real GET, over node:https, pinned to the judged address. */
const pinnedGet: SupplierFetchPort = ({
  url,
  address,
  family,
  accept,
  maxBytes,
  signal,
}) =>
  new Promise((resolve, reject) => {
    const outgoing = httpsRequest(
      {
        host: url.hostname,
        servername: url.hostname,
        port: 443,
        path: `${url.pathname}${url.search}`,
        headers: { Accept: accept, 'User-Agent': USER_AGENT },
        // The judged address, whatever the resolver would say now (DNS rebinding).
        lookup: (_hostname, options, done) => {
          if (options.all) done(null, [{ address, family }]);
          else done(null, address, family);
        },
        rejectUnauthorized: true,
        agent: false,
        signal,
      },
      (incoming) => {
        const status = Number(incoming.statusCode);
        const location = incoming.headers.location ?? null;
        const chunks: Buffer[] = [];
        let size = 0;
        const settle = (bytes: Buffer) =>
          resolve({ status, location, size, bytes });
        incoming.on('error', reject);
        if (status !== 200) {
          incoming.destroy();
          settle(Buffer.alloc(0));
          return;
        }
        incoming.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            incoming.destroy();
            settle(Buffer.alloc(0));
          } else chunks.push(chunk);
        });
        incoming.on('end', () => settle(Buffer.concat(chunks)));
      }
    );
    outgoing.on('error', reject);
    outgoing.end();
  });

/** Runs some work with one deadline for all of it. */
async function withDeadline<T>(
  work: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(unreachable('timeout'));
      controller.abort();
    }, TIMEOUT_MS);
  });
  try {
    return await Promise.race([work(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** The photos of a product JSON that P and H allow, the first ones; none when it is not one. */
function photosOf(bytes: Buffer, base: URL): SupplierPhoto[] {
  let body: unknown;
  try {
    body = JSON.parse(bytes.toString('utf8'));
  } catch {
    return [];
  }
  const parsed = shopifyProduct.safeParse(body);
  if (!parsed.success) return [];
  const photos = new Map<string, SupplierPhoto>();
  for (const { src, alt } of parsed.data.product.images.slice(
    0,
    MAX_PHOTOS_READ
  )) {
    const verdict = judgeSupplierUrl(src, base);
    if (!verdict.ok) continue;
    const url = verdict.url.href;
    photos.set(url, { url, alt: alt ?? null });
  }
  return [...photos.values()].slice(0, MAX_SUPPLIER_PHOTOS);
}

/** The photo of some bytes, when they are one within the size allowed. */
function imageOf(bytes: Buffer): SupplierImage | null {
  const probe = probeImage(bytes);
  if (!probe) return null;
  const { type, width, height } = probe;
  const fits = [width, height].every(
    (side) => side >= 1 && side <= MAX_SIDE_PX
  );
  return fits ? { type, bytes } : null;
}

/** T1.2 over a finished download: what was read from it, or its refusal. */
function admit<T>(size: number, maxBytes: number, read: T | null): T {
  const code = judgeSupplierMediaResponse(true, size, read !== null, maxBytes);
  if (code !== 'MEDIA_SUPPLIER_FETCHED')
    throw new SupplierFailure(code, outcomeOf(code), size);
  return read as T;
}

/** The result of a link refused before any network. */
function refused(
  rawUrl: string,
  code: 'MEDIA_SUPPLIER_URL_INVALID' | 'MEDIA_SUPPLIER_HOST_FORBIDDEN'
) {
  const host =
    code === 'MEDIA_SUPPLIER_HOST_FORBIDDEN' ? new URL(rawUrl).hostname : null;
  return {
    ok: false as const,
    code,
    trace: { host, outcome: outcomeOf(code), bytes: 0 },
  };
}

/**
 * Builds the service: one per process, since it holds the count of downloads in progress.
 *
 * @param ports - The resolver, the GET and the clock; the real ones by default.
 * @returns The two operations of the console.
 */
export function createSupplierMedia(ports: SupplierPorts = {}): SupplierMedia {
  const { lookup = systemLookup, get = pinnedGet, now = Date.now } = ports;
  let running = 0;
  let own: { ips: string[]; until: number } | null = null;

  /** The addresses of a host, or the failure `outcome` names. */
  async function resolveHost(hostname: string, outcome: string) {
    const ips = await lookup(hostname).catch(() => []);
    if (ips.length === 0) throw unreachable(outcome);
    return ips;
  }

  /** Our own addresses, remembered for a moment; without them nothing is brought. */
  async function ownIps(): Promise<string[]> {
    if (own && now() < own.until) return own.ips;
    const ips = await Promise.all(
      OWN_HOSTS.map((host) => resolveHost(host, 'own_dns_failed'))
    );
    own = { ips: ips.flat(), until: now() + OWN_IPS_TTL_MS };
    return own.ips;
  }

  /** One judged GET, and the redirects after it, each judged from the start. */
  async function follow(
    url: URL,
    ask: Pick<SupplierRequest, 'accept' | 'maxBytes' | 'signal'>,
    redirects = 0
  ): Promise<SupplierResponse> {
    const [ips, ours] = await Promise.all([
      resolveHost(url.hostname, 'dns_failed'),
      ownIps(),
    ]);
    if (
      validateSupplierUrlTarget(url.href, ips, ours) !==
      'MEDIA_SUPPLIER_TARGET_OK'
    )
      throw unreachable('ip_blocked');
    // T1.1 read every address, so each has a canonical form; IPv4 first, the widest reach.
    const judged = ips.map((ip) => String(canonicalizeIp(ip)));
    const address = judged.find((ip) => !ip.includes(':')) ?? judged[0];
    const answer = await get({
      ...ask,
      url,
      address,
      family: address.includes(':') ? 6 : 4,
    }).catch(() => {
      throw unreachable('upstream_error');
    });
    if (answer.status === 200) return answer;
    if (answer.status < 300 || answer.status > 399 || answer.location === null)
      // FC 141 T1.3: the status stays in the audit entry; the browser reads one opaque code (A10).
      throw unreachable(`bad_status_${answer.status}`);
    if (redirects === MAX_REDIRECTS) throw unreachable('too_many_redirects');
    const next = judgeSupplierUrl(answer.location, url);
    if (!next.ok)
      throw new SupplierFailure(next.code, `redirect_${outcomeOf(next.code)}`);
    return follow(next.url, ask, redirects + 1);
  }

  /** Runs one download in a free slot, and turns whatever happens into a result. */
  async function bring<T>(
    host: string,
    work: (signal: AbortSignal) => Promise<{ data: T; bytes: number }>
  ): Promise<SupplierResult<T>> {
    if (running >= MAX_CONCURRENT_SUPPLIER_FETCHES)
      return {
        ok: false,
        code: 'MEDIA_SUPPLIER_BUSY',
        trace: { host, outcome: 'busy', bytes: 0 },
      };
    running += 1;
    try {
      const { data, bytes } = await withDeadline(work);
      return { ok: true, data, trace: { host, outcome: 'fetched', bytes } };
    } catch (error) {
      if (!(error instanceof SupplierFailure)) throw error;
      const { code, outcome, bytes } = error;
      return { ok: false, code, trace: { host, outcome, bytes } };
    } finally {
      running -= 1;
    }
  }

  return {
    async listSupplierPhotos(rawUrl) {
      const input = parseSupplierInputUrl(rawUrl);
      if (!input.ok) return refused(rawUrl, input.code);
      const { kind, url } = input;
      if (kind === 'image')
        return {
          ok: true,
          data: [{ url: url.href, alt: null }],
          trace: { host: url.hostname, outcome: 'direct_link', bytes: 0 },
        };
      return bring(url.hostname, async (signal) => {
        const { size, bytes } = await follow(url, {
          accept: 'application/json',
          maxBytes: MAX_JSON_BYTES,
          signal,
        });
        const photos = photosOf(bytes, url);
        const read = photos.length > 0 ? photos : null;
        return { data: admit(size, MAX_JSON_BYTES, read), bytes: size };
      });
    },

    async fetchSupplierImage(rawUrl, width) {
      const verdict = judgeSupplierUrl(rawUrl);
      if (!verdict.ok) return refused(rawUrl, verdict.code);
      const { url } = verdict;
      if (width !== undefined && shouldAppendShopifyWidth(url))
        url.searchParams.set('width', String(width));
      return bring(url.hostname, async (signal) => {
        const { size, bytes } = await follow(url, {
          accept: 'image/webp,image/jpeg,image/png;q=0.9',
          maxBytes: MAX_SUPPLIER_BYTES,
          signal,
        });
        return {
          data: admit(size, MAX_SUPPLIER_BYTES, imageOf(bytes)),
          bytes: size,
        };
      });
    },
  };
}
