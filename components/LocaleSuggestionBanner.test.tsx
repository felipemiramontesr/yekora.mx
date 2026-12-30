// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages, type Locale } from '@/app/i18n';
import { otherLocale } from '@/lib/i18n/localeSet';
import { updateProfile } from '@/lib/api/accountDataClient';
import { LocaleSuggestionBanner } from './LocaleSuggestionBanner';

const world = vi.hoisted(() => ({
  user: null as { preferredLocale?: 'es-MX' | 'en' } | null,
  firstName: null as string | null,
  pathname: '/' as string | null,
}));
vi.mock('next/navigation', () => ({ usePathname: () => world.pathname }));
vi.mock('./useHeaderAccount', () => ({
  useHeaderAccount: () => ({ firstName: world.firstName, user: world.user }),
}));
vi.mock('@/lib/account/headerSession', () => ({
  getHeaderUser: () => world.user,
}));
vi.mock('@/lib/account/sessionHint', () => ({
  readSessionFirstName: () => world.firstName,
}));
vi.mock('@/lib/api/accountDataClient', () => ({ updateProfile: vi.fn() }));

const banner = (locale: Locale) => (
  <LocaleSuggestionBanner
    locale={locale}
    target={otherLocale(locale)}
    messages={getMessages(otherLocale(locale)).localeSuggestion}
  />
);
const show = (locale: Locale = 'es-MX') => render(banner(locale));
const offer = () => screen.queryByRole('complementary');
const languages = vi.spyOn(navigator, 'languages', 'get');
const remember = (locale: Locale) => {
  document.cookie = `yekora_locale=${locale}; Path=/`;
};

beforeEach(() => {
  world.user = null;
  world.firstName = null;
  world.pathname = '/';
  languages.mockReset().mockReturnValue(['es-MX', 'es']);
  vi.mocked(updateProfile).mockReset();
});
afterEach(() => {
  cleanup();
  document.cookie = 'yekora_locale=; Max-Age=0; Path=/';
});

describe('LocaleSuggestionBanner (FC 092 T2.3, FC 143)', () => {
  it('offers English in English to a browser without Spanish, as a plain link to the same page', () => {
    languages.mockReturnValue(['fr-FR']);
    world.pathname = '/catalogo/arnes-alpino/';
    show();
    expect(offer()?.getAttribute('lang')).toBe('en');
    expect(offer()?.getAttribute('aria-label')).toBe('Store language');
    expect(screen.getByText('View this store in English?')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'View in English' });
    expect(link.getAttribute('href')).toBe('/en/catalog/arnes-alpino/');
    expect(link.getAttribute('hreflang')).toBe('en');
    // Nothing is remembered for having been offered.
    expect(document.cookie).not.toContain('yekora_locale');
  });

  it('offers Spanish in Spanish on an English page to a browser that asks for it first', () => {
    world.pathname = '/en/';
    show('en');
    expect(offer()?.getAttribute('lang')).toBe('es-MX');
    expect(
      screen.getByRole('link', { name: 'Ver en español' }).getAttribute('href')
    ).toBe('/');
  });

  it('says nothing to a Spanish browser, nor to an English one that also lists Spanish', () => {
    show();
    expect(offer()).toBeNull();
    cleanup();
    languages.mockReturnValue(['en-US', 'es-MX']);
    show();
    expect(offer()).toBeNull();
  });

  it('is never in the static HTML (FC 091)', () => {
    languages.mockReturnValue(['en-US']);
    remember('en');
    expect(renderToStaticMarkup(banner('es-MX'))).toBe('');
  });

  it('lets the cookie win over the browser, without reading the browser', () => {
    languages.mockReturnValue(['en-US']);
    remember('es-MX');
    show();
    expect(offer()).toBeNull();
    expect(languages).not.toHaveBeenCalled();
    cleanup();
    languages.mockReturnValue(['es-MX']);
    remember('en');
    show();
    expect(offer()).not.toBeNull();
  });

  it('lets the language of the account win over the cookie, without reading the browser', () => {
    remember('es-MX');
    world.user = { preferredLocale: 'en' };
    show();
    expect(offer()).not.toBeNull();
    expect(languages).not.toHaveBeenCalled();
  });

  it('asks the browser when the account has no language', () => {
    languages.mockReturnValue(['en-US']);
    world.user = {};
    world.firstName = 'Ana';
    show();
    expect(offer()).not.toBeNull();
  });

  it('waits for the account while the API answers, then decides (T1.1 P)', () => {
    languages.mockReturnValue(['en-US']);
    world.firstName = 'Ana';
    const { rerender } = show();
    expect(offer()).toBeNull();
    expect(languages).not.toHaveBeenCalled();
    // The account is in Spanish: the offer never showed.
    world.user = { preferredLocale: 'es-MX' };
    rerender(banner('es-MX'));
    expect(offer()).toBeNull();
    // Another person, whose session was over: now the browser counts.
    world.user = null;
    world.firstName = null;
    rerender(banner('es-MX'));
    expect(offer()).not.toBeNull();
  });

  // T1.4: M, R, X.
  it.each([
    [false, false, false, false],
    [false, false, true, false],
    [false, true, false, false],
    [false, true, true, false],
    [true, false, false, false],
    [true, false, true, false],
    [true, true, false, true],
    [true, true, true, false],
  ])(
    'T1.4 · other language=%s public page=%s closed=%s → shown=%s',
    (differs, isPublic, closed, shown) => {
      languages.mockReturnValue(['en-US']);
      const { rerender } = show();
      if (closed) {
        fireEvent.click(
          screen.getByRole('button', { name: 'Stay in Spanish' })
        );
        document.cookie = 'yekora_locale=; Max-Age=0; Path=/';
      }
      world.pathname = isPublic ? '/nosotros/' : '/checkout/';
      world.user = { preferredLocale: differs ? 'en' : 'es-MX' };
      rerender(banner('es-MX'));
      expect(offer() !== null).toBe(shown);
    }
  );

  it('closing it keeps the language of the page in the cookie, and never touches the account', () => {
    remember('en');
    world.user = { preferredLocale: 'en' };
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Stay in Spanish' }));
    expect(offer()).toBeNull();
    expect(document.cookie).toContain('yekora_locale=es-MX');
    expect(updateProfile).not.toHaveBeenCalled();
  });

  it('is remembered for a visitor who closed it: the next page says nothing', () => {
    languages.mockReturnValue(['en-US']);
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Stay in Spanish' }));
    cleanup();
    show();
    expect(offer()).toBeNull();
  });

  it('accepting it remembers the language, in the account too', () => {
    world.user = { preferredLocale: 'en' };
    show();
    fireEvent.click(screen.getByRole('link', { name: 'View in English' }));
    expect(document.cookie).toContain('yekora_locale=en');
    expect(updateProfile).toHaveBeenCalledWith(
      { preferredLocale: 'en' },
      expect.any(Function)
    );
  });

  it('takes an unknown path for the home page', () => {
    languages.mockReturnValue(['en-US']);
    world.pathname = null;
    show();
    expect(
      screen.getByRole('link', { name: 'View in English' }).getAttribute('href')
    ).toBe('/en/');
  });
});
