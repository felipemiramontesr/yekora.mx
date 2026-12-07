// @vitest-environment jsdom
/**
 * FC 093 T2.4 evidence: only the page of a product is a place to return to; every other `next`
 * (another site, a protocol-relative address, another path of this site, a query) is refused.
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
    expect(signInThenReturnPath('es-MX', '/catalogo/a/', 'wishlist')).toBe(
      '/cuenta/?next=%2Fcatalogo%2Fa%2F&action=wishlist'
    );
    expect(signInThenReturnPath('en', '/en/catalog/a/', 'stock-alert')).toBe(
      '/en/account/?next=%2Fen%2Fcatalog%2Fa%2F&action=stock-alert'
    );
  });

  it('reads it back, and ignores a request that is unsafe or incomplete', () => {
    expect(
      pendingReturnOf('?next=%2Fcatalogo%2Fa%2F&action=stock-alert')
    ).toEqual({ next: '/catalogo/a/', action: 'stock-alert' });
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
