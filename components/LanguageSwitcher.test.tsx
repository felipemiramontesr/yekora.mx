// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import { getHeaderUser } from '@/lib/account/headerSession';
import { updateProfile } from '@/lib/api/accountDataClient';
import { LanguageSwitcher } from './LanguageSwitcher';

const pathname = vi.hoisted(() => ({ current: null as string | null }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname.current }));

vi.mock('@/lib/account/headerSession', () => ({ getHeaderUser: vi.fn() }));
vi.mock('@/lib/api/accountDataClient', () => ({ updateProfile: vi.fn() }));

beforeEach(() => {
  vi.mocked(getHeaderUser).mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  document.cookie = 'yekora_locale=; Max-Age=0; Path=/';
  vi.mocked(getHeaderUser).mockReset();
  vi.mocked(updateProfile).mockReset();
});

describe('LanguageSwitcher', () => {
  it('warms up the page of the other language when it is pointed at, touched or focused, never its own (FC 053 T1.2)', () => {
    pathname.current = '/nosotros/';
    for (const fire of [
      fireEvent.pointerEnter,
      fireEvent.focus,
      fireEvent.touchStart,
    ]) {
      document.head.innerHTML = '';
      render(
        <LanguageSwitcher
          locale="es-MX"
          messages={getMessages('es-MX').languageSwitcher}
        />
      );
      fire(screen.getByRole('link', { name: /Español/ }));
      expect(
        document.head.querySelectorAll('link[rel="prefetch"]')
      ).toHaveLength(0);
      fire(screen.getByRole('link', { name: /English/ }));
      const links = document.head.querySelectorAll('link[rel="prefetch"]');
      expect(links).toHaveLength(1);
      expect(links[0]?.getAttribute('href')).toBe('/en/about/');
      cleanup();
    }
  });

  it('links the same page in each language and marks the current one', () => {
    pathname.current = '/nosotros/';
    render(
      <LanguageSwitcher
        locale="es-MX"
        messages={getMessages('es-MX').languageSwitcher}
      />
    );
    const english = screen.getByRole('link', { name: /English/ });
    const spanish = screen.getByRole('link', { name: /Español/ });
    expect(english.getAttribute('href')).toBe('/en/about/');
    expect(english.getAttribute('hreflang')).toBe('en');
    expect(english.getAttribute('aria-current')).toBeNull();
    expect(spanish.getAttribute('href')).toBe('/nosotros/');
    expect(spanish.getAttribute('aria-current')).toBe('true');
    expect(screen.getByRole('navigation', { name: 'Idioma' })).toBeTruthy();
  });

  it('shows only the two-letter codes, with the full language as the accessible name (FC 046 T2.1)', () => {
    pathname.current = '/nosotros/';
    const { container } = render(
      <LanguageSwitcher
        locale="es-MX"
        messages={getMessages('es-MX').languageSwitcher}
      />
    );
    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual(['ES', 'EN']);
    // The accessible name starts with the visible code and then names the language in full
    // (WCAG 2.5.3 Label in Name).
    expect(links.map((link) => link.getAttribute('aria-label'))).toEqual([
      'ES, Español',
      'EN, English',
    ]);
    expect(links.map((link) => link.getAttribute('lang'))).toEqual([
      'es-MX',
      'en',
    ]);
    // No globe and no full names on screen.
    expect(container.querySelector('svg')).toBeNull();
  });

  it('gives each code a touch target of at least 44 × 44 px of its own, with no layer reaching out of it (FC 052 T2.3)', () => {
    pathname.current = '/nosotros/';
    render(
      <LanguageSwitcher
        locale="es-MX"
        messages={getMessages('es-MX').languageSwitcher}
      />
    );
    const nav = screen.getByRole('navigation', { name: 'Idioma' });
    // The pill is 46 px high (44 px inside its 1 px border) and each link fills it, at least 44 px
    // wide (min-w-11).
    expect(nav.className).toContain('h-[46px]');
    for (const link of screen.getAllByRole('link')) {
      expect(link.className).toContain('h-full');
      expect(link.className).toContain('min-w-11');
      // No transparent layer: what can be pressed is what is seen.
      expect(link.className).not.toContain('after:');
    }
  });

  it('highlights the current language and leaves the other as a link to switch to', () => {
    pathname.current = '/';
    render(
      <LanguageSwitcher
        locale="en"
        messages={getMessages('en').languageSwitcher}
      />
    );
    const current = screen.getByRole('link', { name: /English/ });
    const other = screen.getByRole('link', { name: /Español/ });
    expect(current.getAttribute('aria-current')).toBe('true');
    expect(current.className).toContain('bg-marfil');
    expect(other.getAttribute('aria-current')).toBeNull();
    expect(other.className).not.toContain('bg-marfil');
  });

  it('keeps the same product on a product page (FC 008)', () => {
    pathname.current = '/catalogo/arnes-alpino/';
    render(
      <LanguageSwitcher
        locale="es-MX"
        messages={getMessages('es-MX').languageSwitcher}
      />
    );
    expect(
      screen.getByRole('link', { name: /English/ }).getAttribute('href')
    ).toBe('/en/catalog/arnes-alpino/');
  });

  it('falls back to the locale root when the path is unknown', () => {
    pathname.current = null;
    render(
      <LanguageSwitcher
        locale="en"
        messages={getMessages('en').languageSwitcher}
      />
    );
    expect(
      screen.getByRole('link', { name: /Español/ }).getAttribute('href')
    ).toBe('/');
    expect(screen.getByRole('navigation', { name: 'Language' })).toBeTruthy();
  });

  describe('remembers the language chosen (FC 092 T2.2)', () => {
    const renderSwitcher = () => {
      pathname.current = '/nosotros/';
      render(
        <LanguageSwitcher
          locale="es-MX"
          messages={getMessages('es-MX').languageSwitcher}
        />
      );
    };

    it('writes the cookie, and only for the other language, when nobody is signed in', () => {
      renderSwitcher();
      fireEvent.click(screen.getByRole('link', { name: /Español/ }));
      expect(document.cookie).not.toContain('yekora_locale');
      fireEvent.click(screen.getByRole('link', { name: /English/ }));
      expect(document.cookie).toContain('yekora_locale=en');
      expect(updateProfile).not.toHaveBeenCalled();
    });

    it('also saves the language of a signed-in account, with a phone or without, kept alive past the page change', () => {
      for (const phone of ['4929421780', null]) {
        vi.mocked(updateProfile).mockReset();
        vi.mocked(getHeaderUser).mockReturnValue({
          fullName: 'Ana Flores Baca',
          phone,
        } as never);
        renderSwitcher();
        fireEvent.click(screen.getByRole('link', { name: /English/ }));
        expect(document.cookie).toContain('yekora_locale=en');
        const [input, send] = vi.mocked(updateProfile).mock.calls[0] ?? [];
        expect(input).toEqual({ preferredLocale: 'en' });
        const fetched = vi.fn();
        vi.stubGlobal('fetch', fetched);
        void send?.('/x', { method: 'PATCH' });
        expect(fetched).toHaveBeenCalledWith('/x', {
          method: 'PATCH',
          keepalive: true,
        });
        vi.unstubAllGlobals();
        cleanup();
      }
    });
  });
});
