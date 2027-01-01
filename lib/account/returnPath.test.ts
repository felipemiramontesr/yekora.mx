// @vitest-environment jsdom
/**
 * FC 093 T2.4 evidence: only the page of a product is a place to return to; every other `next`
 * (another site, a protocol-relative address, another path of this site, a query) is refused. FC 148:
 * the page of a family also keeps the SKU chosen in it, and no other parameter.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  pendingReturnOf,
  rememberAlertConfirmation,
  signInThenReturnPath,
  takeAlertConfirmation,
} from './returnPath';

describe('the product a person may return to', () => {
  it.each(['/catalogo/mochila-1/', '/en/catalog/mochila-1/', '/catalogo/a/'])(
    'accepts %s',
    (path) => {
      expect(
        pendingReturnOf(`?next=${encodeURIComponent(path)}&action=wishlist`)
      ).toEqual({
        next: path,
        action: 'wishlist',
        slug: path.split('/').at(-2),
        chosen: null,
      });
    }
  );

  it.each([
    '/catalogo/bota/?sku=BOTA-N-26',
    '/en/catalog/bota-alpina/?sku=A',
    `/catalogo/bota/?sku=${'A'.repeat(64)}`,
  ])('accepts the variant chosen in a family: %s', (path) => {
    const next = encodeURIComponent(path);
    expect(
      pendingReturnOf(`?next=${next}&action=wishlist&product=bota-negro-26`)
    ).toEqual({
      next: path,
      action: 'wishlist',
      slug: 'bota-negro-26',
      chosen: {
        sku: path.split('=')[1],
        familySlug: path.split('/').at(-2),
      },
    });
  });

  it('ignores the product named when the page is that of a loose one', () => {
    const next = encodeURIComponent('/catalogo/mochila/');
    expect(
      pendingReturnOf(`?next=${next}&action=wishlist&product=otra`)
    ).toMatchObject({ slug: 'mochila', chosen: null });
  });

  it.each([null, 'Bota', 'bota/../x', 'https://evil.example', '', 'bota'])(
    'goes back without a product when the address names no variant: %s',
    (product) => {
      const named =
        product === null ? '' : `&product=${encodeURIComponent(product)}`;
      const next = encodeURIComponent('/catalogo/bota/?sku=A-1');
      expect(pendingReturnOf(`?next=${next}&action=wishlist${named}`)).toEqual({
        next: '/catalogo/bota/?sku=A-1',
        action: 'wishlist',
        slug: null,
        chosen: { sku: 'A-1', familySlug: 'bota' },
      });
    }
  );

  it.each([
    null,
    '',
    'https://evil.example/catalogo/a/',
    '//evil.example/catalogo/a/',
    '/\\evil.example',
    'javascript:alert(1)',
    '/cuenta/',
    '/catalogo/',
    '/catalogo/a',
    '/catalogo/a/?x=1',
    '/catalogo/a/#x',
    '/catalogo/A_B/',
    '/catalogo/a/b/',
    '/en/catalogo/a/',
    '/catalogo/a/?sku=',
    '/catalogo/a/?sku=a-1',
    '/catalogo/a/?sku=-A',
    '/catalogo/a/?sku=A_1',
    '/catalogo/a/?sku=A%201',
    `/catalogo/a/?sku=${'A'.repeat(65)}`,
    '/catalogo/a/?sku=A&x=1',
    '/catalogo/a/?x=1&sku=A',
    '/catalogo/a/?sku=A&sku=B',
    '/catalogo/a/?sku=A#x',
    '/catalogo/a/?sku=A\n',
    '/catalogo/a/?sku=https://evil.example',
    '/catalogo/a?sku=A',
    '/catalogo/?sku=A',
    '/cuenta/?sku=A',
    '//evil.example/catalogo/a/?sku=A',
    'https://evil.example/catalogo/a/?sku=A',
  ])('refuses %s', (path) => {
    const search =
      path === null
        ? '?action=wishlist'
        : `?next=${encodeURIComponent(path)}&action=wishlist`;
    expect(pendingReturnOf(search)).toBeNull();
  });
});

describe('the way out and back', () => {
  it('goes to the account area of the page language, carrying where and what', () => {
    expect(signInThenReturnPath('es-MX', '/catalogo/a/', 'wishlist', 'a')).toBe(
      '/cuenta/?next=%2Fcatalogo%2Fa%2F&action=wishlist'
    );
    expect(
      signInThenReturnPath('en', '/en/catalog/a/', 'stock-alert', 'a')
    ).toBe('/en/account/?next=%2Fen%2Fcatalog%2Fa%2F&action=stock-alert');
    // FC 148: the page of a family does not say which of its variants it was.
    const family = signInThenReturnPath(
      'es-MX',
      '/catalogo/bota/?sku=B-26',
      'wishlist',
      'bota-26'
    );
    expect(family).toBe(
      '/cuenta/?next=%2Fcatalogo%2Fbota%2F%3Fsku%3DB-26&action=wishlist&product=bota-26'
    );
    expect(pendingReturnOf(family.slice('/cuenta/'.length))).toEqual({
      next: '/catalogo/bota/?sku=B-26',
      action: 'wishlist',
      slug: 'bota-26',
      chosen: { sku: 'B-26', familySlug: 'bota' },
    });
  });

  it('reads it back, and ignores a request that is unsafe or incomplete', () => {
    expect(
      pendingReturnOf('?next=%2Fcatalogo%2Fa%2F&action=stock-alert')
    ).toEqual({
      next: '/catalogo/a/',
      action: 'stock-alert',
      slug: 'a',
      chosen: null,
    });
    expect(pendingReturnOf('?next=%2Fcatalogo%2Fa%2F&action=other')).toBeNull();
    expect(pendingReturnOf('?next=%2Fcatalogo%2Fa%2F')).toBeNull();
    expect(
      pendingReturnOf('?next=https%3A%2F%2Fevil.example&action=wishlist')
    ).toBeNull();
    expect(pendingReturnOf('')).toBeNull();
  });
});

describe('the confirmation of an alert saved on the way back', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    globalThis.sessionStorage.clear();
  });

  it('is said once, then forgotten', () => {
    expect(takeAlertConfirmation()).toBe(false);
    rememberAlertConfirmation();
    expect(takeAlertConfirmation()).toBe(true);
    expect(takeAlertConfirmation()).toBe(false);
  });

  it('never fails when storage is blocked', () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    });
    expect(() => rememberAlertConfirmation()).not.toThrow();
    expect(takeAlertConfirmation()).toBe(false);
  });
});
