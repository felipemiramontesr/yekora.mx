// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberLocale } from '@/lib/i18n/rememberLocale';
import { FooterLocaleLink } from './FooterLocaleLink';

const pathname = vi.hoisted(() => ({ current: null as string | null }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname.current }));
vi.mock('@/lib/i18n/rememberLocale', () => ({ rememberLocale: vi.fn() }));

/** Opens an address of the site and shows its link to English. */
const at = (path: string, search = '') => {
  pathname.current = path;
  globalThis.history.replaceState(null, '', `${path}${search}`);
  render(<FooterLocaleLink target="en" name="English" />);
  return screen.getByRole('link', { name: 'English' });
};
const prefetched = () =>
  [...document.head.querySelectorAll('link[rel="prefetch"]')].map((link) =>
    link.getAttribute('href')
  );

beforeEach(() => {
  document.head.innerHTML = '';
  vi.mocked(rememberLocale).mockReset();
});
afterEach(cleanup);

describe('FooterLocaleLink (FC 143 T2.2)', () => {
  it('leads to the same page in the other language, named and marked in that language', () => {
    const link = at('/catalogo/arnes-alpino/');
    expect(link.getAttribute('href')).toBe('/en/catalog/arnes-alpino/');
    expect(link.getAttribute('hreflang')).toBe('en');
    expect(link.getAttribute('lang')).toBe('en');
    expect(link.className).toContain('tap-target');
  });

  it('leads to the home page when the path is unknown', () => {
    pathname.current = null;
    render(<FooterLocaleLink target="es-MX" name="Español" />);
    expect(screen.getByRole('link').getAttribute('href')).toBe('/');
  });

  it('is prerendered without the query and carries it once mounted, also after a filter changes it', () => {
    const link = at('/catalogo/', '?disciplina=escalada');
    expect(
      renderToStaticMarkup(<FooterLocaleLink target="en" name="English" />)
    ).toContain('href="/en/catalog/"');
    expect(link.getAttribute('href')).toBe('/en/catalog/?disciplina=escalada');
    globalThis.history.replaceState(null, '', '/catalogo/?disciplina=campismo');
    fireEvent.pointerEnter(link);
    expect(link.getAttribute('href')).toBe('/en/catalog/?disciplina=campismo');
  });

  it.each([
    ['pointed at', fireEvent.pointerEnter],
    ['focused', fireEvent.focus],
    ['touched', fireEvent.touchStart],
  ])('warms the page up when %s (FC 053 T1.2)', (_how, fire) => {
    const link = at('/catalogo/', '?disciplina=escalada');
    expect(prefetched()).toEqual([]);
    fire(link);
    expect(prefetched()).toEqual(['/en/catalog/?disciplina=escalada']);
  });

  it('never fetches ahead the query of a private page: it may hold a token or an action', () => {
    const link = at('/cuenta/', '?action=reset-password&token=secreto');
    fireEvent.pointerEnter(link);
    expect(prefetched()).toEqual(['/en/account/']);
    expect(link.getAttribute('href')).toBe(
      '/en/account/?action=reset-password&token=secreto'
    );
  });

  it('remembers the language only when it is chosen', () => {
    const link = at('/nosotros/');
    expect(rememberLocale).not.toHaveBeenCalled();
    fireEvent.click(link);
    expect(rememberLocale).toHaveBeenCalledWith('en');
  });
});
