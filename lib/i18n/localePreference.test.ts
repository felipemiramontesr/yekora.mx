// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '@/app/i18n';
import {
  readLocaleCookie,
  resolveLocaleSuggestion,
  writeLocaleCookie,
} from './localePreference';

afterEach(() => {
  document.cookie = 'yekora_locale=; Max-Age=0; Path=/';
  vi.restoreAllMocks();
});

describe('writeLocaleCookie (FC 092 T2.1)', () => {
  it('writes the language for a year, on the whole site, with SameSite=Lax', () => {
    const set = vi.spyOn(document, 'cookie', 'set');
    writeLocaleCookie('en');
    expect(set.mock.calls[0]?.[0]).toBe(
      'yekora_locale=en; Max-Age=31536000; Path=/; SameSite=Lax'
    );
    expect(document.cookie).toContain('yekora_locale=en');
  });

  it('adds Secure on https', () => {
    const set = vi.spyOn(document, 'cookie', 'set');
    vi.spyOn(globalThis, 'location', 'get').mockReturnValue({
      protocol: 'https:',
    } as Location);
    writeLocaleCookie('es-MX');
    expect(String(set.mock.calls[0]?.[0])).toContain('; Secure');
  });

  it('refuses a value outside the white list', () => {
    writeLocaleCookie('fr' as Locale);
    expect(document.cookie).not.toContain('yekora_locale');
  });
});

describe('readLocaleCookie (FC 092 T2.1)', () => {
  it('reads only the two published languages', () => {
    expect(readLocaleCookie('a=1; yekora_locale=en; b=2')).toBe('en');
    expect(readLocaleCookie('yekora_locale=es-MX')).toBe('es-MX');
  });

  it('ignores a missing, empty or foreign value', () => {
    expect(readLocaleCookie('')).toBeNull();
    expect(readLocaleCookie('other=en')).toBeNull();
    expect(readLocaleCookie('yekora_locale=')).toBeNull();
    expect(readLocaleCookie('yekora_locale=fr')).toBeNull();
    expect(readLocaleCookie('yekora_locale=<script>')).toBeNull();
  });

  it('reads the cookie of the document by default', () => {
    expect(readLocaleCookie()).toBeNull();
    writeLocaleCookie('en');
    expect(readLocaleCookie()).toBe('en');
  });
});

describe('resolveLocaleSuggestion (FC 092 T1.1, the 8 rows)', () => {
  const rows: [Locale | null, Locale | null, Locale, boolean, Locale][] = [
    // account, cookie, page, suggest, target
    ['en', 'en', 'es-MX', true, 'en'], // A K M
    ['en', 'en', 'en', false, 'en'], // A K ¬M
    ['en', null, 'es-MX', true, 'en'], // A ¬K M
    ['en', null, 'en', false, 'en'], // A ¬K ¬M
    [null, 'en', 'es-MX', true, 'en'], // ¬A K M
    [null, 'en', 'en', false, 'en'], // ¬A K ¬M
    [null, null, 'es-MX', false, 'es-MX'], // ¬A ¬K: M cannot hold
    [null, null, 'en', false, 'en'], // ¬A ¬K: M cannot hold
  ];
  it.each(rows)(
    'account %s, cookie %s, page %s → suggest %s toward %s',
    (accountLocale, cookieLocale, pageLocale, suggestSwitch, targetLocale) => {
      expect(
        resolveLocaleSuggestion({ accountLocale, cookieLocale, pageLocale })
      ).toEqual({
        suggestSwitch,
        targetLocale,
        code: suggestSwitch ? 'LOCALE_SUGGEST_SWITCH' : 'LOCALE_KEEP_CURRENT',
      });
    }
  );

  it('lets the account win over a different cookie', () => {
    expect(
      resolveLocaleSuggestion({
        accountLocale: 'es-MX',
        cookieLocale: 'en',
        pageLocale: 'en',
      })
    ).toMatchObject({ suggestSwitch: true, targetLocale: 'es-MX' });
  });
});
