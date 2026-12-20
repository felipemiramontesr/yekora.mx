/**
 * FC 115 evidence: the eight rows of T1.1 (what may be connected to) and of T1.2 (what may be
 * accepted), and the parts T1.1 stands on: the strict address, the hosts that are never allowed,
 * the product page of Shopify and which addresses are on the public Internet.
 */
import { describe, expect, it } from 'vitest';
import {
  canonicalizeIp,
  judgeSupplierMediaResponse,
  judgeSupplierUrl,
  parseSupplierInputUrl,
  shouldAppendShopifyWidth,
  supplierMediaFetchSchema,
  supplierPhotosRequestSchema,
  validateSupplierUrlTarget,
} from './supplierMediaTypes';

/** An IPv4 address from its four numbers. */
const ip = (...parts: [number, number, number, number]) => parts.join('.');

/** The addresses of a list written one after another. */
const listed = (text: string) => text.trim().split(/\s+/);

const PUBLIC = ip(23, 227, 38, 65);
const PRIVATE = ip(10, 0, 0, 1);
const OWN = ip(151, 101, 1, 6);
const PHOTO = 'https://example.com/a.jpg';

/** Whether one address, alone, lets a photo be brought. */
const open = (address: string, own: string[] = [OWN]) =>
  validateSupplierUrlTarget(PHOTO, [address], own) ===
  'MEDIA_SUPPLIER_TARGET_OK';

describe('T1.1 SupplierUrlAllowlistGate (FC 115)', () => {
  const FORBIDDEN = 'https://apiv1.yekora.mx/a.jpg';
  const PLAIN = PHOTO.replace('https', 'http');
  const PLAIN_OWN = FORBIDDEN.replace('https', 'http');
  it.each([
    ['⊤⊤⊤', PHOTO, [PUBLIC], 'MEDIA_SUPPLIER_TARGET_OK'],
    ['⊤⊤⊥', PHOTO, [PRIVATE], 'MEDIA_SUPPLIER_FETCH_FAILED'],
    ['⊤⊥⊤', FORBIDDEN, [PUBLIC], 'MEDIA_SUPPLIER_HOST_FORBIDDEN'],
    ['⊤⊥⊥', FORBIDDEN, [PRIVATE], 'MEDIA_SUPPLIER_HOST_FORBIDDEN'],
    ['⊥⊤⊤', PLAIN, [PUBLIC], 'MEDIA_SUPPLIER_URL_INVALID'],
    ['⊥⊤⊥', PLAIN, [], 'MEDIA_SUPPLIER_URL_INVALID'],
    ['⊥⊥⊤', PLAIN_OWN, [PUBLIC], 'MEDIA_SUPPLIER_URL_INVALID'],
    ['⊥⊥⊥', PLAIN_OWN, [], 'MEDIA_SUPPLIER_URL_INVALID'],
  ])('row %s of P, H, U', (_row, url, ips, effect) => {
    expect(validateSupplierUrlTarget(url, ips, [OWN])).toBe(effect);
  });

  it('U: needs an address, every one public, and none of ours in any writing', () => {
    expect(validateSupplierUrlTarget(PHOTO, [], [OWN])).toBe(
      'MEDIA_SUPPLIER_FETCH_FAILED'
    );
    expect(validateSupplierUrlTarget(PHOTO, [PUBLIC, '127.0.0.1'], [])).toBe(
      'MEDIA_SUPPLIER_FETCH_FAILED'
    );
    expect(open(OWN)).toBe(false);
    expect(open(`::ffff:${OWN}`)).toBe(false);
    const [hex, long, short] = listed(
      '::ffff:9765:106 2606:4700:0:0::1 2606:4700::1'
    );
    expect(open(hex)).toBe(false);
    expect(open(long, [short])).toBe(false);
    expect(open(short)).toBe(true);
    expect(open(OWN, [`::FFFF:${OWN}`])).toBe(false);
  });
});

describe('P: the strict address', () => {
  it.each([
    'http://example.com/a.jpg',
    'ftp://example.com/a.jpg',
    'https://user:pass@example.com/a.jpg',
    'https://user@example.com/a.jpg',
    'https://example.com:8443/a.jpg',
    'https://127.0.0.1/a.jpg',
    'https://2130706433/a.jpg',
    'https://0x7f.1/a.jpg',
    'https://[::1]/a.jpg',
    'https://example.com/../a.jpg',
    'https://example.com/%2e%2E/a.jpg',
    'https://example.com/a b.jpg',
    'https://example.com/a\u0000.jpg',
    String.raw`https://example.com\a.jpg`,
    'https://',
    'example.com/a.jpg',
    '',
    `https://example.com/${'a'.repeat(2048)}`,
  ])('refuses %j', (raw) => {
    expect(judgeSupplierUrl(raw)).toEqual({
      ok: false,
      code: 'MEDIA_SUPPLIER_URL_INVALID',
    });
  });

  it('drops the fragment, the port 443 and the final dot of the host', () => {
    const verdict = judgeSupplierUrl(
      ' https://CDN.Example.com.:443/A.jpg?v=1#x '
    );
    expect(verdict.ok && verdict.url.href).toBe(
      'https://cdn.example.com/A.jpg?v=1'
    );
  });

  it('reads an address relative to the page that named it', () => {
    const base = new URL('https://shop.example.com/products/a.json');
    const relative = judgeSupplierUrl('//cdn.shopify.com/a.jpg', base);
    expect(relative.ok && relative.url.href).toBe(
      'https://cdn.shopify.com/a.jpg'
    );
  });
});

describe('H: the hosts that are never allowed', () => {
  it.each([
    'yekora.mx',
    'yekora.mx.',
    'apiv1.yekora.mx',
    'YEKORA.MX.',
    'localhost',
    'localhost.',
    'app.localhost',
    'foo.local',
    'foo.internal',
    'metadata',
  ])('refuses %s', (host) => {
    expect(judgeSupplierUrl(`https://${host}/a.jpg`)).toEqual({
      ok: false,
      code: 'MEDIA_SUPPLIER_HOST_FORBIDDEN',
    });
  });

  it('allows a host that only looks like ours', () => {
    expect(judgeSupplierUrl('https://notyekora.mx/a.jpg').ok).toBe(true);
  });
});

describe('what was pasted', () => {
  const read = (raw: string) => {
    const input = parseSupplierInputUrl(raw);
    return input.ok ? [input.kind, input.url.href] : input.code;
  };

  it.each([
    'https://shop.example.com/products/hulk-hms?variant=1',
    'https://shop.example.com/collections/belay/products/Hulk-HMS#top',
    'https://shop.example.com/products/hulk-hms/',
    'https://shop.example.com/products/hulk-hms.json',
  ])('reads the product page %s', (raw) => {
    expect(read(raw)).toEqual([
      'product',
      'https://shop.example.com/products/hulk-hms.json',
    ]);
  });

  it.each([
    'https://example.com/img/a.jpg?v=2',
    'https://example.com/products/a.JPG',
    'https://example.com/products',
    'https://example.com/collections/a/b/c',
    'https://example.com/collections/products',
    'https://example.com/',
  ])('takes %s as a direct link', (raw) => {
    expect(read(raw)).toEqual(['image', raw]);
  });

  it('refuses a handle Shopify cannot have, and a link that is not one', () => {
    expect(read('https://shop.example.com/products/a_b')).toBe(
      'MEDIA_SUPPLIER_HOST_FORBIDDEN'
    );
    expect(read(`https://s.example.com/products/${'a'.repeat(256)}`)).toBe(
      'MEDIA_SUPPLIER_HOST_FORBIDDEN'
    );
    expect(read('nothing')).toBe('MEDIA_SUPPLIER_URL_INVALID');
  });

  it('asks for a width only of the CDN of Shopify', () => {
    const asks = (url: string) => shouldAppendShopifyWidth(new URL(url));
    expect(asks('https://cdn.shopify.com/s/files/a.jpg')).toBe(true);
    expect(asks('https://shop.example.com/cdn/shop/files/a.jpg')).toBe(true);
    expect(asks('https://example.com/a.jpg')).toBe(false);
  });

  it('takes a link, and no width but that of a thumbnail', () => {
    expect(supplierPhotosRequestSchema.safeParse({ url: ' ' }).success).toBe(
      false
    );
    expect(
      supplierMediaFetchSchema.safeParse({ url: PHOTO, width: 300 }).success
    ).toBe(true);
    expect(
      supplierMediaFetchSchema.safeParse({ url: PHOTO, width: 301 }).success
    ).toBe(false);
  });
});

describe('addresses', () => {
  it.each(
    `8.8.8.8 = 8.8.8.8
    2606:4700:0000:0000:0000:0000:0000:0001 = 2606:4700::1
    2606:4700::1 = 2606:4700::1
    FE80::1%eth0 = fe80::1
    ::ffff:151.101.1.6 = 151.101.1.6
    ::ffff:9765:0106 = 151.101.1.6
    ::ffff:0:1 = 0.0.0.1`
      .split('\n')
      .map((row) => row.trim().split(' = '))
  )('writes %s as %s', (address, canonical) => {
    expect(canonicalizeIp(address)).toBe(canonical);
  });

  it.each(['999.1.1.1', '010.0.0.1', 'not an address'])(
    'does not read %s as an address',
    (text) => {
      expect(canonicalizeIp(text)).toBeNull();
    }
  );

  it.each(
    listed(`
      0.0.0.0 10.255.0.1 100.64.0.1 100.127.255.255 127.0.0.1 169.254.169.254
      172.16.0.1 172.31.255.255 192.0.0.1 192.0.2.1 192.88.99.1 192.168.1.1
      198.19.0.1 198.51.100.1 203.0.113.9 224.0.0.1 255.255.255.255
      :: ::1 fe80::1 fc00::1 ff02::1 64:ff9b::1 ::ffff:127.0.0.1
      ::ffff:169.254.169.254 2001::1 2001:db8::1 2002:7f00:1::1 3fff:1::1
      nonsense
    `)
  )('%s is not public', (address) => {
    expect(open(address)).toBe(false);
  });

  it.each(
    listed(`
      8.8.8.8 100.63.255.255 100.128.0.1 172.32.0.1 223.255.255.255
      ::ffff:8.8.8.8 2606:4700::1 2001:4860:4860::8888 3fff:1000::1
    `)
  )('%s is public', (address) => {
    expect(open(address)).toBe(true);
  });
});

describe('T1.2 SupplierMediaResponseGate (FC 115)', () => {
  const CAP = 10_485_760;
  it.each([
    [true, 1, true, 'MEDIA_SUPPLIER_FETCHED'],
    [true, CAP, false, 'MEDIA_UNSAFE_TYPE'],
    [true, CAP + 1, true, 'MEDIA_SUPPLIER_TOO_LARGE'],
    [true, 0, false, 'MEDIA_SUPPLIER_TOO_LARGE'],
    [false, 1, true, 'MEDIA_SUPPLIER_FETCH_FAILED'],
    [false, 1, false, 'MEDIA_SUPPLIER_FETCH_FAILED'],
    [false, 0, true, 'MEDIA_SUPPLIER_FETCH_FAILED'],
    [false, CAP + 1, false, 'MEDIA_SUPPLIER_FETCH_FAILED'],
  ])('O %s, %i bytes, M %s → %s', (ok, size, probed, effect) => {
    expect(judgeSupplierMediaResponse(ok, size, probed)).toBe(effect);
  });

  it('takes the cap of what was asked for', () => {
    expect(judgeSupplierMediaResponse(true, 11, true, 10)).toBe(
      'MEDIA_SUPPLIER_TOO_LARGE'
    );
  });
});
