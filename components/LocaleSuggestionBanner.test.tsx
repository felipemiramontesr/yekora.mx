// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages, type Locale } from '@/app/i18n';
import { LocaleSuggestionBanner } from './LocaleSuggestionBanner';

const account = vi.hoisted(() => ({
  user: null as { preferredLocale?: 'es-MX' | 'en' } | null,
}));
vi.mock('./useHeaderAccount', () => ({
  useHeaderAccount: () => ({ firstName: null, user: account.user }),
}));

const show = (locale: Locale) =>
  render(
    <LocaleSuggestionBanner
      locale={locale}
      messages={getMessages(locale).localeSuggestion}
    />
  );

beforeEach(() => {
  vi.resetModules();
});
afterEach(() => {
  cleanup();
  account.user = null;
  document.cookie = 'yekora_locale=; Max-Age=0; Path=/';
});

describe('LocaleSuggestionBanner (FC 092 T2.3)', () => {
  it('offers the remembered language as a plain link, never a redirect', () => {
    document.cookie = 'yekora_locale=en; Path=/';
    show('es-MX');
    const link = screen.getByRole('link', { name: 'Ver en English' });
    expect(link.getAttribute('href')).toBe('/en/');
    expect(link.getAttribute('hreflang')).toBe('en');
    expect(screen.getByText('Tu idioma preferido es inglés.')).toBeTruthy();
    expect(screen.getByRole('complementary')).toBeTruthy();
  });

  it('offers Spanish on the English home when Spanish is remembered', () => {
    document.cookie = 'yekora_locale=es-MX; Path=/';
    show('en');
    expect(
      screen.getByRole('link', { name: 'View in Español' }).getAttribute('href')
    ).toBe('/');
  });

  it('says nothing when the remembered language is the page language, or when none is', () => {
    document.cookie = 'yekora_locale=es-MX; Path=/';
    show('es-MX');
    expect(screen.queryByRole('complementary')).toBeNull();
    cleanup();
    document.cookie = 'yekora_locale=; Max-Age=0; Path=/';
    show('es-MX');
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('never reads the language of the browser nor writes the cookie by itself', () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US');
    show('es-MX');
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.cookie).not.toContain('yekora_locale');
    vi.restoreAllMocks();
  });

  it('lets the language of the account win over a different cookie', () => {
    document.cookie = 'yekora_locale=es-MX; Path=/';
    account.user = { preferredLocale: 'en' };
    show('es-MX');
    expect(screen.getByRole('link', { name: 'Ver en English' })).toBeTruthy();
  });

  it('ignores an account without a language and falls back to the cookie', () => {
    document.cookie = 'yekora_locale=en; Path=/';
    account.user = {};
    show('es-MX');
    expect(screen.getByRole('link', { name: 'Ver en English' })).toBeTruthy();
  });

  it('closes without touching the cookie, and stays closed on the next visit to the page', async () => {
    document.cookie = 'yekora_locale=en; Path=/';
    show('es-MX');
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Seguir en español' }))
    );
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.cookie).toContain('yekora_locale=en');
    cleanup();
    show('es-MX');
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});
