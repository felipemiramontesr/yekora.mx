// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '@/app/i18n';
import {
  consultsBrowserLocale,
  detectBrowserLocale,
  isPublicBannerRoute,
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
        resolveLocaleSuggestion({
          accountLocale,
          cookieLocale,
          browserLocale: null,
          pageLocale,
        })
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
        browserLocale: 'en',
        pageLocale: 'en',
      })
    ).toMatchObject({ suggestSwitch: true, targetLocale: 'es-MX' });
  });
});

describe('the language of the browser (FC 143)', () => {
  it('comes after the account and the cookie, and before the page (T0.1)', () => {
    const page = { accountLocale: null, pageLocale: 'es-MX' } as const;
    expect(
      resolveLocaleSuggestion({
        ...page,
        cookieLocale: null,
        browserLocale: 'en',
      })
    ).toMatchObject({ suggestSwitch: true, targetLocale: 'en' });
    expect(
      resolveLocaleSuggestion({
        ...page,
        cookieLocale: 'es-MX',
        browserLocale: 'en',
      })
    ).toMatchObject({ suggestSwitch: false });
  });

  // T1.1: A, C, P.
  it.each([
    [false, false, false, true],
    [false, false, true, false],
    [false, true, false, false],
    [false, true, true, false],
    [true, false, false, false],
    [true, false, true, false],
    [true, true, false, false],
    [true, true, true, false],
  ])(
    'T1.1 · account=%s cookie=%s pending=%s → asked=%s',
    (account, cookie, sessionPending, asked) => {
      expect(
        consultsBrowserLocale({
          accountLocale: account ? 'en' : null,
          cookieLocale: cookie ? 'en' : null,
          sessionPending,
        })
      ).toBe(asked);
    }
  );

  // T1.2: L ∧ ¬S. The row without tags and with a Spanish one cannot exist.
  it.each([
    [undefined, null],
    [[], null],
    [[''], null],
    [['en-US'], 'en'],
    [['fr-FR', 'de'], 'en'],
    [['est', 'fil'], 'en'],
    [['en-US', 'es-MX'], null],
    [['en', 'ES-419'], null],
    [['es'], null],
  ] as const)('T1.2 · a Spanish page and %j → %s', (languages, offered) => {
    expect(detectBrowserLocale('es-MX', languages)).toBe(offered);
  });

  // T1.3: L ∧ F.
  it.each([
    [undefined, null],
    [[], null],
    [['', 'es-MX'], 'es-MX'],
    [['es-MX', 'en'], 'es-MX'],
    [['en-US', 'es-MX'], null],
    [['fr-FR'], null],
  ] as const)('T1.3 · an English page and %j → %s', (languages, offered) => {
    expect(detectBrowserLocale('en', languages)).toBe(offered);
  });

  it.each([
    ['/checkout', false],
    ['/checkout/exito/', false],
    ['/en/checkout/', false],
    ['/en/checkout/cancel/', false],
    ['/cuenta/', false],
    ['/cuenta/panel/', false],
    ['/en/account', false],
    ['/en/account/security/', false],
    ['/desuscribir/', false],
    ['/en/unsubscribe/', false],
    ['/offline/', false],
    ['/en/offline/', false],
    ['/', true],
    ['/en/', true],
    ['/catalogo/arnes-alpino/', true],
    ['/en/catalog', true],
    ['/carrito/', true],
    ['/disciplina/escalada/', true],
    ['/cuentas-claras/', true],
  ])('T1.4 R · %s is a page that may show the offer: %s', (path, shown) => {
    expect(isPublicBannerRoute(path)).toBe(shown);
  });
});
