/**
 * What a supplier link may be, and what its answer must be (FC 115, K-118).
 *
 * There is no list of brands (a decision of the owner): a direct image link of any public site, or
 * the product page of any Shopify store. What keeps the API from being used to reach a private
 * network (OWASP A10) is therefore written here, as pure functions the service asks before it
 * opens any socket:
 * - {@link judgeSupplierUrl}: a strict https address (P) on an outside host (H);
 * - {@link validateSupplierUrlTarget}: P, H and every resolved address public and not ours (U),
 *   the eight rows of T1.1;
 * - {@link judgeSupplierMediaResponse}: the eight rows of T1.2 over what was downloaded.
 *
 * The module also holds the schemas the API and the console share, so it uses nothing of Node.
 *
 * @module
 */
import { z } from 'zod';

/** Longest address accepted, as typed, as found in a product or as a redirect names it. */
const MAX_URL_LENGTH = 2048;

/** Most photos of one product offered to choose from. */
export const MAX_SUPPLIER_PHOTOS = 10;

/** Largest image downloaded: 10 MB. The crop then uploads at most 2 MB. */
export const MAX_SUPPLIER_BYTES = 10_485_760;

/** Width of the thumbnails, the only resize a link may ask for. */
export const SUPPLIER_THUMBNAIL_WIDTH = 300;

const linkField = z.string().trim().min(1).max(MAX_URL_LENGTH);

/** Body of `POST /v1/admin/catalog/media/supplier-photos`. */
export const supplierPhotosRequestSchema = z.strictObject({ url: linkField });

/** Answer of `POST /v1/admin/catalog/media/supplier-photos`: the photos to choose from. */
export const supplierPhotosResponseSchema = z.object({
  photos: z
    .array(z.object({ url: z.string(), alt: z.string().nullable() }))
    .min(1)
    .max(MAX_SUPPLIER_PHOTOS),
});

/** Body of `POST /v1/admin/catalog/media/fetch-supplier`. */
export const supplierMediaFetchSchema = z.strictObject({
  url: linkField,
  width: z.literal(SUPPLIER_THUMBNAIL_WIDTH).optional(),
});

/** Why an address is refused before any network: it is not strict (¬P) or not an outside host (¬H). */
type SupplierUrlRefusal =
  'MEDIA_SUPPLIER_URL_INVALID' | 'MEDIA_SUPPLIER_HOST_FORBIDDEN';

/** An address the service may resolve, or why not. */
type SupplierUrlVerdict =
  { ok: true; url: URL } | { ok: false; code: SupplierUrlRefusal };

/** What a person pasted: one image, or a Shopify product whose photos come as JSON. */
type SupplierInput =
  | { ok: true; kind: 'image' | 'product'; url: URL }
  | { ok: false; code: SupplierUrlRefusal };

/** Spaces, control characters, backslashes and parent folders, also encoded. */
const UNSAFE_TEXT = /[\s\p{Cc}\\]|(?:\.|%2e){2}/iu;

/** A handle of Shopify. */
const HANDLE = /^[a-z0-9-]{1,255}$/;

/** A file name of an image: it is never a product page, wherever the site keeps it. */
const IMAGE_FILE = /\.(?:jpe?g|png|webp)$/i;

/** An IPv4 address in its only canonical form, with no leading zeros. */
const DOTTED_IPV4 = /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/;

/** An IPv4 address inside an IPv6 one, as the URL parser writes it. */
const MAPPED_IPV4 = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/;

/** Names that only mean something inside a machine or a private network, and ours. */
const FORBIDDEN_DOMAINS = [
  'yekora.mx',
  'localhost',
  'local',
  'internal',
] as const;

/** A host name in lower case and without its final dots, which name the same host. */
function bareHost(hostname: string): string {
  let host = hostname.trim().toLowerCase();
  while (host.endsWith('.')) host = host.slice(0, -1);
  return host;
}

/** Whether a host is ours, of this machine, of a private network, or has a single label. */
function isForbiddenHost(hostname: string): boolean {
  const host = bareHost(hostname);
  return (
    !host.includes('.') ||
    FORBIDDEN_DOMAINS.some(
      (domain) => host === domain || host.endsWith(`.${domain}`)
    )
  );
}

/** P of T1.1: the strict address, without its fragment, or null. */
function strictUrl(raw: string, base?: URL): URL | null {
  const text = raw.trim();
  if (text === '' || text.length > MAX_URL_LENGTH || UNSAFE_TEXT.test(text))
    return null;
  if (!URL.canParse(text, base)) return null;
  const url = new URL(text, base);
  const strict =
    url.protocol === 'https:' &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    !url.hostname.startsWith('[') &&
    !DOTTED_IPV4.test(url.hostname);
  if (!strict) return null;
  url.hash = '';
  url.hostname = bareHost(url.hostname);
  return url;
}

/**
 * The handle a product page names: `/products/<handle>` or `/collections/<c>/products/<handle>`,
 * with or without `.json`. Undefined when the address is not one of those pages.
 */
function productHandle(url: URL): string | undefined {
  const parts = url.pathname.split('/').filter(Boolean);
  const page =
    (parts.length === 2 && parts[0] === 'products') ||
    (parts.length === 4 &&
      parts[0] === 'collections' &&
      parts[2] === 'products');
  const last = parts.at(-1);
  if (!page || last === undefined || IMAGE_FILE.test(last)) return undefined;
  const name = last.toLowerCase();
  return name.endsWith('.json') ? name.slice(0, -5) : name;
}

/**
 * P and H of T1.1: everything that can be judged without the network. It is asked for the pasted
 * link, for each photo a product names and for each redirect.
 *
 * @param raw - The address as it came.
 * @param base - The address it is relative to: the product or the page that redirected.
 * @returns The strict address, or its refusal.
 */
export function judgeSupplierUrl(raw: string, base?: URL): SupplierUrlVerdict {
  const url = strictUrl(raw, base);
  if (url === null) return { ok: false, code: 'MEDIA_SUPPLIER_URL_INVALID' };
  const handle = productHandle(url);
  const allowed =
    !isForbiddenHost(url.hostname) &&
    (handle === undefined || HANDLE.test(handle));
  return allowed
    ? { ok: true, url }
    : { ok: false, code: 'MEDIA_SUPPLIER_HOST_FORBIDDEN' };
}

/**
 * Reads what the person pasted. A Shopify product page becomes the address of its public JSON,
 * without the query (the variant) nor the fragment; anything else is taken as a direct image link.
 *
 * @param raw - The link as it was pasted.
 * @returns What to ask for, or why the link is refused.
 */
export function parseSupplierInputUrl(raw: string): SupplierInput {
  const verdict = judgeSupplierUrl(raw);
  if (!verdict.ok) return verdict;
  const handle = productHandle(verdict.url);
  return handle === undefined
    ? { ok: true, kind: 'image', url: verdict.url }
    : {
        ok: true,
        kind: 'product',
        url: new URL(`/products/${handle}.json`, verdict.url),
      };
}

/**
 * Whether the server of an image resizes by `?width=`: Shopify's CDN, on its own host or behind
 * the store's. Any other address is asked for as it is, so no signature breaks.
 *
 * @param url - The address of the image.
 * @returns True when a width may be added.
 */
export function shouldAppendShopifyWidth(url: URL): boolean {
  return (
    url.hostname === 'cdn.shopify.com' || url.pathname.startsWith('/cdn/shop/')
  );
}

/** An IPv6 address as the URL parser writes it, without its zone, or null. */
function canonicalIpv6(address: string): string | null {
  const literal = `https://[${address.split('%')[0]}]/`;
  return URL.canParse(literal) ? new URL(literal).hostname.slice(1, -1) : null;
}

/**
 * One way to write each address, so two writings of the same one always compare equal: IPv4 in
 * decimal, IPv6 compressed and in lower case, and an IPv4 inside an IPv6 as that IPv4.
 *
 * @param address - An address as DNS gives it.
 * @returns Its canonical form, or null when it is not an address.
 */
export function canonicalizeIp(address: string): string | null {
  if (DOTTED_IPV4.test(address))
    return URL.canParse(`https://${address}/`) ? address : null;
  const ipv6 = canonicalIpv6(address);
  const mapped = ipv6 === null ? null : MAPPED_IPV4.exec(ipv6);
  if (!mapped) return ipv6;
  return mapped
    .slice(1)
    .map((half) => Number.parseInt(half, 16))
    .flatMap((half) => [half >> 8, half & 255])
    .join('.');
}

/** An IPv4 address as its 32-bit number. */
const ipv4Number = (address: string) =>
  address.split('.').reduce((total, part) => total * 256 + Number(part), 0);

/**
 * The IPv4 ranges that are not on the public Internet (IANA special-purpose registry): the first
 * three numbers of each one and the length of its prefix.
 */
const CLOSED_IPV4 = [
  [0, 0, 0, 8],
  [10, 0, 0, 8],
  [100, 64, 0, 10],
  [127, 0, 0, 8],
  [169, 254, 0, 16],
  [172, 16, 0, 12],
  [192, 0, 0, 24],
  [192, 0, 2, 24],
  [192, 88, 99, 24],
  [192, 168, 0, 16],
  [198, 18, 0, 15],
  [198, 51, 100, 24],
  [203, 0, 113, 24],
  [224, 0, 0, 4],
  [240, 0, 0, 4],
].map(([a, b, c, prefix]) => ({
  first: ipv4Number(`${a}.${b}.${c}.0`),
  size: 2 ** (32 - prefix),
}));

/**
 * Whether a canonical IPv6 is public: only the global unicast block (2000::/3), without the
 * ranges inside it that are reserved, are for documentation or carry an IPv4 (Teredo, 6to4).
 * Loopback, fc00::/7, fe80::/10, multicast and 64:ff9b::/96 are all outside that block.
 */
function isPublicIpv6(address: string): boolean {
  const [first, second] = address
    .split(':')
    .map((group) => Number.parseInt(group || '0', 16));
  if (first < 0x2000 || first > 0x3fff || first === 0x2002) return false;
  if (first === 0x2001) return second >= 0x200 && second !== 0xdb8;
  return first !== 0x3fff || second >= 0x1000;
}

/** Whether an address is on the public Internet. */
function isPublicIp(address: string): boolean {
  const canonical = canonicalizeIp(address);
  if (canonical === null) return false;
  if (canonical.includes(':')) return isPublicIpv6(canonical);
  const value = ipv4Number(canonical);
  return !CLOSED_IPV4.some(
    ({ first, size }) => value >= first && value < first + size
  );
}

/**
 * T1.1, asked before each connection: P ∧ H ∧ U. U needs at least one address, every one of them
 * public and none of them ours, so one private address among public ones refuses the host.
 *
 * @param url - The address to connect to.
 * @param resolvedIps - Every address its host resolves to.
 * @param ownIps - The addresses of our own site and API.
 * @returns The effect of the row: the target is allowed, or the code of its refusal.
 */
export function validateSupplierUrlTarget(
  url: string,
  resolvedIps: readonly string[],
  ownIps: readonly string[]
):
  | 'MEDIA_SUPPLIER_TARGET_OK'
  | 'MEDIA_SUPPLIER_FETCH_FAILED'
  | SupplierUrlRefusal {
  const verdict = judgeSupplierUrl(url);
  if (!verdict.ok) return verdict.code;
  const own = new Set(ownIps.map(canonicalizeIp));
  const open =
    resolvedIps.length > 0 &&
    resolvedIps.every(
      (address) => isPublicIp(address) && !own.has(canonicalizeIp(address))
    );
  return open ? 'MEDIA_SUPPLIER_TARGET_OK' : 'MEDIA_SUPPLIER_FETCH_FAILED';
}

/**
 * T1.2, asked of each download: O ∧ S ∧ M.
 *
 * @param ok - O: the final answer was a 200, in time and within the redirects allowed.
 * @param sizeBytes - The bytes received; S is between 1 and `maxBytes`.
 * @param probed - M: the bytes are a photo, or a product with at least one photo.
 * @param maxBytes - The cap of what was asked for: an image unless said otherwise.
 * @returns The effect of the row: accepted, or the code of its refusal.
 */
export function judgeSupplierMediaResponse(
  ok: boolean,
  sizeBytes: number,
  probed: boolean,
  maxBytes: number = MAX_SUPPLIER_BYTES
):
  | 'MEDIA_SUPPLIER_FETCHED'
  | 'MEDIA_UNSAFE_TYPE'
  | 'MEDIA_SUPPLIER_TOO_LARGE'
  | 'MEDIA_SUPPLIER_FETCH_FAILED' {
  if (!ok) return 'MEDIA_SUPPLIER_FETCH_FAILED';
  if (sizeBytes < 1 || sizeBytes > maxBytes) return 'MEDIA_SUPPLIER_TOO_LARGE';
  return probed ? 'MEDIA_SUPPLIER_FETCHED' : 'MEDIA_UNSAFE_TYPE';
}
