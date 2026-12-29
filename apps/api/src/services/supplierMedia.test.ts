/**
 * FC 115 evidence (T2.1, T2.2), with no network: the resolver and the GET are doubles, and the
 * real ones run over doubles of node:dns and node:https. A link only reaches a public address that
 * is not ours, the socket is pinned to the address that was judged, each redirect is judged again,
 * at most four downloads run at a time, and every failure of the network reads the same.
 */
import { EventEmitter } from 'node:events';
import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSupplierMedia } from './supplierMedia';

vi.mock('node:dns/promises', () => ({ lookup: vi.fn() }));
vi.mock('node:https', () => ({ request: vi.fn() }));

type Ports = Required<NonNullable<Parameters<typeof createSupplierMedia>[0]>>;
type DnsLookupPort = Ports['lookup'];
type SupplierFetchPort = Ports['get'];

const PUBLIC = [23, 227, 38, 65].join('.');
const PUBLIC_V6 = ['2620', '127', 'f00f', 'e', '', ''].join(':');
const OWN = [151, 101, 1, 6].join('.');
const SHOP = 'https://shop.example.com/products/hulk-hms';
const PHOTO = 'https://photos.example.com/a.png';

/** A PNG header of the given size. */
function png(width = 600, height = 400): Buffer {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

/** An answer of the GET double. */
const answer = (
  body: Buffer | string = '',
  { status = 200, location = null as string | null, size = -1 } = {}
) => {
  const bytes = Buffer.from(body as string);
  return { status, location, size: size < 0 ? bytes.length : size, bytes };
};

/** A product JSON with these photos. */
const product = (images: object[]) =>
  answer(JSON.stringify({ product: { images } }));

/** A redirect. */
const moved = (location: string) => answer('', { status: 301, location });

/** A service whose hosts resolve as `hosts` says, public by default. */
function service(
  get: SupplierFetchPort,
  hosts: Record<string, string[] | Error> = {}
) {
  const lookup = vi.fn<DnsLookupPort>(async (host) => {
    const found =
      hosts[host] ?? (host.endsWith('yekora.mx') ? [OWN] : [PUBLIC]);
    if (found instanceof Error) throw found;
    return found;
  });
  const clock = { now: 0 };
  const media = createSupplierMedia({ lookup, get, now: () => clock.now });
  return { media, lookup, clock };
}

/** A GET that gives these answers, in order. */
const getting = (...answers: ReturnType<typeof answer>[]) => {
  const get = vi.fn<SupplierFetchPort>();
  for (const one of answers) get.mockResolvedValueOnce(one);
  return get;
};

afterEach(() => {
  vi.useRealTimers();
});

describe('fetchSupplierImage (FC 115)', () => {
  it('brings a photo with the type of its bytes, pinned to the judged IPv4', async () => {
    const get = getting(answer(png()));
    const { media } = service(get, {
      'photos.example.com': [PUBLIC_V6, PUBLIC],
    });
    expect(await media.fetchSupplierImage(PHOTO)).toEqual({
      ok: true,
      data: { type: 'image/png', bytes: png() },
      trace: { host: 'photos.example.com', outcome: 'fetched', bytes: 33 },
    });
    expect(get.mock.calls[0][0]).toMatchObject({
      address: PUBLIC,
      family: 4,
      accept: 'image/webp,image/jpeg,image/png;q=0.9',
      maxBytes: 10_485_760,
    });
  });

  it('pins an IPv6 when the host has no IPv4', async () => {
    const get = getting(answer(png()));
    const { media } = service(get, { 'photos.example.com': [PUBLIC_V6] });
    await media.fetchSupplierImage(PHOTO);
    expect(get.mock.calls[0][0]).toMatchObject({
      address: PUBLIC_V6,
      family: 6,
    });
  });

  it('asks only Shopify for a width', async () => {
    const get = getting(answer(png()), answer(png()), answer(png()));
    const { media } = service(get);
    await media.fetchSupplierImage('https://cdn.shopify.com/a.png?v=1', 300);
    await media.fetchSupplierImage(PHOTO, 300);
    await media.fetchSupplierImage('https://cdn.shopify.com/a.png?v=1');
    expect(get.mock.calls.map(([{ url }]) => url.href)).toEqual([
      'https://cdn.shopify.com/a.png?v=1&width=300',
      PHOTO,
      'https://cdn.shopify.com/a.png?v=1',
    ]);
  });

  it.each([
    ['http://example.com/a.png', 'MEDIA_SUPPLIER_URL_INVALID', null],
    [
      'https://apiv1.yekora.mx/a.png',
      'MEDIA_SUPPLIER_HOST_FORBIDDEN',
      'apiv1.yekora.mx',
    ],
  ])('refuses %s with no network', async (url, code, host) => {
    const { media, lookup } = service(getting());
    expect(await media.fetchSupplierImage(url)).toMatchObject({
      ok: false,
      code,
      trace: { host },
    });
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, string[] | Error>, string]>([
    ['a private one', { 'photos.example.com': [PUBLIC, '::1'] }, 'ip_blocked'],
    ['our own', { 'photos.example.com': [OWN] }, 'ip_blocked'],
    [
      'our own inside an IPv6',
      { 'photos.example.com': [`::ffff:${OWN}`] },
      'ip_blocked',
    ],
    [
      'a name that does not resolve',
      { 'photos.example.com': new Error('ENOTFOUND') },
      'dns_failed',
    ],
    ['a name with no address', { 'photos.example.com': [] }, 'dns_failed'],
    [
      'ours not resolving',
      { 'yekora.mx': new Error('ESERVFAIL') },
      'own_dns_failed',
    ],
  ])(
    'connects to nothing with %s address, and only the trail says why',
    async (_case, hosts, outcome) => {
      const get = getting();
      expect(await service(get, hosts).media.fetchSupplierImage(PHOTO)).toEqual(
        {
          ok: false,
          code: 'MEDIA_SUPPLIER_FETCH_FAILED',
          trace: { host: 'photos.example.com', outcome, bytes: 0 },
        }
      );
      expect(get).not.toHaveBeenCalled();
    }
  );

  it('remembers our own addresses for a minute', async () => {
    const get = vi.fn<SupplierFetchPort>(async () => answer(png()));
    const { media, lookup, clock } = service(get);
    const asked = () =>
      lookup.mock.calls.filter(([host]) => host === 'yekora.mx').length;
    await media.fetchSupplierImage(PHOTO);
    await media.fetchSupplierImage(PHOTO);
    expect(asked()).toBe(1);
    clock.now = 60_000;
    await media.fetchSupplierImage(PHOTO);
    expect(asked()).toBe(2);
  });

  it.each([
    ['not found', 404],
    ['a store that turns the server away', 403],
    ['a store that asks to slow down', 429],
    ['another success', 204],
    ['a redirect to nowhere', 302],
  ])('reads %s as a failure', async (_case, status) => {
    const { media } = service(getting(answer('', { status })));
    expect(await media.fetchSupplierImage(PHOTO)).toMatchObject({
      code: 'MEDIA_SUPPLIER_FETCH_FAILED',
      trace: { outcome: `bad_status_${status}` },
    });
  });

  it('reads a connection or TLS failure as the same failure', async () => {
    const get = vi.fn<SupplierFetchPort>().mockRejectedValue(new Error('TLS'));
    expect(await service(get).media.fetchSupplierImage(PHOTO)).toMatchObject({
      code: 'MEDIA_SUPPLIER_FETCH_FAILED',
      trace: { outcome: 'upstream_error' },
    });
  });

  it('follows two redirects, judging each host, and not a third', async () => {
    const get = getting(
      moved('/b.png'),
      moved('https://cdn.example.com/c.png'),
      answer(png())
    );
    const { media, lookup } = service(get);
    expect((await media.fetchSupplierImage(PHOTO)).ok).toBe(true);
    expect(get.mock.calls.map(([{ url }]) => url.href)).toEqual([
      PHOTO,
      'https://photos.example.com/b.png',
      'https://cdn.example.com/c.png',
    ]);
    expect(lookup).toHaveBeenCalledWith('cdn.example.com');
    const loop = vi.fn<SupplierFetchPort>(async () => moved('/again.png'));
    expect(await service(loop).media.fetchSupplierImage(PHOTO)).toMatchObject({
      code: 'MEDIA_SUPPLIER_FETCH_FAILED',
      trace: { outcome: 'too_many_redirects' },
    });
    expect(loop).toHaveBeenCalledTimes(3);
  });

  it.each([
    [
      'https://yekora.mx/a',
      'MEDIA_SUPPLIER_HOST_FORBIDDEN',
      'redirect_host_forbidden',
    ],
    [
      'http://example.com/a',
      'MEDIA_SUPPLIER_URL_INVALID',
      'redirect_url_invalid',
    ],
    [
      'https://inside.example.com/a',
      'MEDIA_SUPPLIER_FETCH_FAILED',
      'ip_blocked',
    ],
  ])('stops at a redirect to %s', async (location, code, outcome) => {
    const get = getting(moved(location));
    const { media } = service(get, { 'inside.example.com': ['127.0.0.1'] });
    expect(await media.fetchSupplierImage(PHOTO)).toMatchObject({
      code,
      trace: { host: 'photos.example.com', outcome },
    });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['an SVG', answer('<svg onload="x()"/>'), 'MEDIA_UNSAFE_TYPE'],
    ['a page', answer('<!doctype html>'), 'MEDIA_UNSAFE_TYPE'],
    ['a photo too wide', answer(png(8001, 10)), 'MEDIA_UNSAFE_TYPE'],
    ['a photo too tall', answer(png(10, 8001)), 'MEDIA_UNSAFE_TYPE'],
    ['a photo with no width', answer(png(0, 10)), 'MEDIA_UNSAFE_TYPE'],
    [
      'a photo over 10 MB',
      answer('', { size: 10_485_761 }),
      'MEDIA_SUPPLIER_TOO_LARGE',
    ],
  ])('refuses %s', async (_case, reply, code) => {
    const { media } = service(getting(reply));
    expect(await media.fetchSupplierImage(PHOTO)).toMatchObject({
      ok: false,
      code,
      trace: { bytes: reply.size },
    });
  });

  it('refuses a fifth download at once; at 8 seconds it stops them and frees the slots', async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const get = vi.fn<SupplierFetchPort>(({ signal }) => {
      signals.push(signal);
      return new Promise(() => undefined);
    });
    const { media } = service(get);
    const pending = [1, 2, 3, 4].map(() => media.fetchSupplierImage(PHOTO));
    await vi.advanceTimersByTimeAsync(7999);
    expect(signals.filter(({ aborted }) => aborted)).toEqual([]);
    expect(await media.fetchSupplierImage(PHOTO)).toEqual({
      ok: false,
      code: 'MEDIA_SUPPLIER_BUSY',
      trace: { host: 'photos.example.com', outcome: 'busy', bytes: 0 },
    });
    expect(get).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);
    for (const result of await Promise.all(pending))
      expect(result).toMatchObject({
        code: 'MEDIA_SUPPLIER_FETCH_FAILED',
        trace: { outcome: 'timeout' },
      });
    expect(signals.every(({ aborted }) => aborted)).toBe(true);
    get.mockResolvedValueOnce(answer(png()));
    expect((await media.fetchSupplierImage(PHOTO)).ok).toBe(true);
  });

  it('never hides a fault of our own as a failure of the supplier', async () => {
    const get = vi.fn<SupplierFetchPort>(async () => undefined as never);
    await expect(
      service(get).media.fetchSupplierImage(PHOTO)
    ).rejects.toBeInstanceOf(TypeError);
  });
});

describe('listSupplierPhotos (FC 115)', () => {
  it('gives a direct link back with no network', async () => {
    const { media, lookup } = service(getting());
    expect(await media.listSupplierPhotos(`${PHOTO}#x`)).toEqual({
      ok: true,
      data: [{ url: PHOTO, alt: null }],
      trace: { host: 'photos.example.com', outcome: 'direct_link', bytes: 0 },
    });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('reads the JSON of a product: allowed photos only, once each', async () => {
    const get = getting(
      product([
        { src: 'https://cdn.shopify.com/a.jpg', alt: 'Frente' },
        { src: 'https://yekora.mx/b.jpg', alt: null },
        { src: 'https://cdn.shopify.com:8443/c.jpg' },
        { src: '//cdn.shopify.com/d.jpg' },
        { src: 'https://cdn.shopify.com/a.jpg', alt: 'Frente' },
      ])
    );
    const { media } = service(get);
    expect(await media.listSupplierPhotos(`${SHOP}?variant=1`)).toMatchObject({
      ok: true,
      data: [
        { url: 'https://cdn.shopify.com/a.jpg', alt: 'Frente' },
        { url: 'https://cdn.shopify.com/d.jpg', alt: null },
      ],
    });
    expect(get.mock.calls[0][0]).toMatchObject({
      accept: 'application/json',
      maxBytes: 524_288,
    });
    expect(get.mock.calls[0][0].url.href).toBe(`${SHOP}.json`);
  });

  it('looks at 50 photos and gives 10', async () => {
    const good = (at: number) => ({ src: `https://cdn.shopify.com/${at}.jpg` });
    const bad = Array.from({ length: 49 }, () => ({
      src: 'https://yekora.mx/a.jpg',
    }));
    const listed = async (images: object[]) => {
      const { media } = service(getting(product(images)));
      const result = await media.listSupplierPhotos(SHOP);
      return result.ok && result.data.length;
    };
    expect(await listed(Array.from({ length: 12 }, (_, at) => good(at)))).toBe(
      10
    );
    expect(await listed([...bad, good(1), good(2)])).toBe(1);
  });

  it.each([
    ['a page', answer('<!doctype html>'), 'MEDIA_UNSAFE_TYPE'],
    ['another JSON', answer('{"items":[]}'), 'MEDIA_UNSAFE_TYPE'],
    ['a product with no photos', product([]), 'MEDIA_UNSAFE_TYPE'],
    [
      'a JSON over 512 KB',
      answer('', { size: 524_289 }),
      'MEDIA_SUPPLIER_TOO_LARGE',
    ],
  ])('refuses %s', async (_case, reply, code) => {
    const { media } = service(getting(reply));
    expect(await media.listSupplierPhotos(SHOP)).toMatchObject({
      ok: false,
      code,
    });
  });

  it('refuses a forbidden link', async () => {
    const { media } = service(getting());
    expect(
      await media.listSupplierPhotos('https://localhost/products/a')
    ).toMatchObject({ ok: false, code: 'MEDIA_SUPPLIER_HOST_FORBIDDEN' });
  });
});

describe('the real ports (FC 115)', () => {
  /** What node:https hands to the callback. */
  class Incoming extends EventEmitter {
    destroy = vi.fn();
    constructor(
      readonly statusCode: number,
      readonly headers: Record<string, string> = {}
    ) {
      super();
    }
  }
  const outgoing = Object.assign(new EventEmitter(), { end: vi.fn() });

  /** Makes node:https answer with `incoming`, then runs `play` on it. */
  function replying(incoming: Incoming, play: () => void = () => undefined) {
    vi.mocked(httpsRequest).mockImplementationOnce(((
      _options: unknown,
      respond: (message: Incoming) => void
    ) => {
      queueMicrotask(() => {
        respond(incoming);
        play();
      });
      return outgoing;
    }) as never);
  }

  beforeEach(() => {
    vi.mocked(httpsRequest).mockReset();
    vi.mocked(dnsLookup).mockImplementation((async (host: string) => [
      { address: host.endsWith('yekora.mx') ? OWN : PUBLIC, family: 4 },
    ]) as never);
  });

  it('asks over TLS, pinned, with the name of the host and nothing of ours', async () => {
    const incoming = new Incoming(200);
    replying(incoming, () => {
      incoming.emit('data', png().subarray(0, 10));
      incoming.emit('data', png().subarray(10));
      incoming.emit('end');
    });
    expect(
      await createSupplierMedia().fetchSupplierImage(`${PHOTO}?v=1`)
    ).toMatchObject({ ok: true, data: { bytes: png() } });
    const options = vi.mocked(httpsRequest).mock
      .calls[0][0] as unknown as Record<string, unknown>;
    expect(options).toMatchObject({
      host: 'photos.example.com',
      servername: 'photos.example.com',
      port: 443,
      path: '/a.png?v=1',
      rejectUnauthorized: true,
    });
    expect(options.headers).toEqual({
      Accept: 'image/webp,image/jpeg,image/png;q=0.9',
      'User-Agent': 'YekoraCatalogFetcher/1.0',
    });
    const pinned = options.lookup as (
      host: string,
      options: { all?: boolean },
      done: (...result: unknown[]) => void
    ) => void;
    const done = vi.fn();
    pinned('photos.example.com', { all: true }, done);
    pinned('photos.example.com', {}, done);
    expect(done.mock.calls).toEqual([
      [null, [{ address: PUBLIC, family: 4 }]],
      [null, PUBLIC, 4],
    ]);
  });

  it('cuts the download when it passes the cap', async () => {
    const incoming = new Incoming(200);
    replying(incoming, () => {
      incoming.emit('data', Buffer.alloc(524_288));
      incoming.emit('data', Buffer.alloc(1));
    });
    expect(await createSupplierMedia().listSupplierPhotos(SHOP)).toMatchObject({
      code: 'MEDIA_SUPPLIER_TOO_LARGE',
    });
    expect(incoming.destroy).toHaveBeenCalledTimes(1);
  });

  it('reads no body but that of a 200, and gives the redirect to be judged', async () => {
    const incoming = new Incoming(302, { location: 'https://yekora.mx/' });
    replying(incoming);
    expect(await createSupplierMedia().fetchSupplierImage(PHOTO)).toMatchObject(
      { code: 'MEDIA_SUPPLIER_HOST_FORBIDDEN' }
    );
    expect(incoming.destroy).toHaveBeenCalledTimes(1);
  });

  it('fails when the connection breaks, before or during the answer', async () => {
    const incoming = new Incoming(200);
    replying(incoming, () => incoming.emit('error', new Error('ECONNRESET')));
    const failed = { trace: { outcome: 'upstream_error' } };
    const media = createSupplierMedia();
    expect(await media.fetchSupplierImage(PHOTO)).toMatchObject(failed);
    vi.mocked(httpsRequest).mockImplementationOnce((() => {
      queueMicrotask(() => outgoing.emit('error', new Error('ECONNREFUSED')));
      return outgoing;
    }) as never);
    expect(await media.fetchSupplierImage(PHOTO)).toMatchObject(failed);
  });
});
