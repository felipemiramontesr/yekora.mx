// @vitest-environment jsdom
/**
 * FC 099 F2 (T2.5) evidence of the site's maintenance notice: empty while the store is open, in
 * the page's language with the time the store expects to be back during a window, inside a live
 * region that is always there.
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import type { PublicStatus } from '@/lib/account/maintenanceTypes';
import { MaintenanceBanner } from './MaintenanceBanner';

/** The status the mocked store serves, and its followers. */
const store = vi.hoisted(() => ({
  current: {
    active: false,
    endsAt: null,
    message: { es: '', en: '' },
  } as PublicStatus['maintenance'],
  listeners: new Set<() => void>(),
}));

vi.mock('@/lib/maintenance/status', () => ({
  subscribeStoreStatus: (listener: () => void) => {
    store.listeners.add(listener);
    return () => store.listeners.delete(listener);
  },
  storeStatusSnapshot: () => store.current,
}));

/** Serves a new status, as the one read of the page would. */
function serve(next: PublicStatus['maintenance']) {
  act(() => {
    store.current = next;
    for (const listener of store.listeners) listener();
  });
}

const WINDOW: PublicStatus['maintenance'] = {
  active: true,
  // 15:30 in Mexico City.
  endsAt: '2026-12-10T21:30:00.000Z',
  message: {
    es: 'Estamos acomodando el inventario.',
    en: 'We are restocking.',
  },
};

/** The live region of the notice, always in the page. */
const region = () =>
  document.querySelector('[data-maintenance-region]') as HTMLElement;

afterEach(() => {
  cleanup();
  store.current = { active: false, endsAt: null, message: { es: '', en: '' } };
  store.listeners.clear();
});

describe('MaintenanceBanner', () => {
  it('keeps an empty live region while the store is open', () => {
    const { container } = render(
      <MaintenanceBanner
        locale="es-MX"
        texts={getMessages('es-MX').maintenance}
      />
    );
    expect(region().getAttribute('aria-live')).toBe('polite');
    expect(region().getAttribute('role')).toBeNull();
    expect(region().textContent).toBe('');
    expect(container.querySelector('[data-maintenance-banner]')).toBeNull();
  });

  it('announces a window in Spanish with the time of Mexico City', () => {
    render(
      <MaintenanceBanner
        locale="es-MX"
        texts={getMessages('es-MX').maintenance}
      />
    );
    serve(WINDOW);
    const text = region().textContent;
    expect(text).toContain('Tienda en mantenimiento.');
    expect(text).toContain('Estamos acomodando el inventario.');
    expect(text).toMatch(
      /Volvemos hacia las 3:30.*p\.\s?m\..*hora del centro de México\./
    );
    expect(text).not.toContain('We are restocking.');
  });

  it('announces it in English on the English site', () => {
    render(
      <MaintenanceBanner locale="en" texts={getMessages('en').maintenance} />
    );
    serve(WINDOW);
    const text = region().textContent;
    expect(text).toContain('The store is under maintenance.');
    expect(text).toContain('We are restocking.');
    expect(text).toMatch(/back around 3:30\sPM, Mexico City time\./);
  });

  it('leaves the time out when the window has no end to tell', () => {
    render(
      <MaintenanceBanner locale="en" texts={getMessages('en').maintenance} />
    );
    serve({ ...WINDOW, endsAt: null });
    const text = region().textContent;
    expect(text).toContain('We are restocking.');
    expect(text).not.toContain('Mexico City time');
  });

  it('leaves when the window ends', () => {
    render(
      <MaintenanceBanner locale="en" texts={getMessages('en').maintenance} />
    );
    serve(WINDOW);
    serve({ active: false, endsAt: null, message: { es: '', en: '' } });
    expect(region().textContent).toBe('');
  });
});
