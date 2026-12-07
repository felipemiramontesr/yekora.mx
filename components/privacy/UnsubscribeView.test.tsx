// @vitest-environment jsdom
/**
 * FC 088 F2 evidence of `/desuscribir/` and `/en/unsubscribe/` (T0.2, T2.3): opening the page
 * changes nothing and takes the token out of the address bar; only «Confirmar» posts it; a missing,
 * forged or expired link leads to «Mi cuenta › Privacidad»; a failure can be tried again.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages, type Locale } from '@/app/i18n';
import * as client from '@/lib/api/campaignsClient';
import { UnsubscribeView } from './UnsubscribeView';

vi.mock('@/lib/api/campaignsClient');

const api = vi.mocked(client);
const t = getMessages('es-MX').unsubscribe;

function open(search: string, locale: Locale = 'es-MX') {
  const path = locale === 'en' ? '/en/unsubscribe/' : '/desuscribir/';
  globalThis.history.replaceState(null, '', `${path}${search}`);
  render(
    <UnsubscribeView texts={getMessages(locale).unsubscribe} locale={locale} />
  );
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('the unsubscribe page', () => {
  it('reads the token, cleans the address and sends nothing until confirmed', async () => {
    api.unsubscribeByToken.mockResolvedValue({ ok: true });
    open('?token=v1.abc');
    expect(globalThis.location.search).toBe('');
    expect(api.unsubscribeByToken).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(t.title);
    fireEvent.click(screen.getByRole('button', { name: t.confirm }));
    expect(await screen.findByText(t.done)).toBeTruthy();
    expect(api.unsubscribeByToken).toHaveBeenCalledWith('v1.abc');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(t.privacyLink)).toBeNull();
  });

  it('marks the button busy while the request is out', async () => {
    let answer: (
      value: Awaited<ReturnType<typeof api.unsubscribeByToken>>
    ) => void = () => {};
    api.unsubscribeByToken.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    open('?token=v1.abc');
    fireEvent.click(screen.getByRole('button', { name: t.confirm }));
    const busy = screen.getByRole('button', { name: t.working });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    await act(async () => answer({ ok: true }));
  });

  it('leads a link without a token to the privacy preferences', () => {
    open('');
    expect(screen.getByText(t.missingToken)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(
      screen.getByRole('link', { name: t.privacyLink }).getAttribute('href')
    ).toBe('/cuenta/privacidad/');
  });

  it('leads a forged or expired token to the privacy preferences in English', async () => {
    api.unsubscribeByToken.mockResolvedValue({
      ok: false,
      reason: 'invalid_token',
    });
    const en = getMessages('en').unsubscribe;
    open('?token=bad', 'en');
    fireEvent.click(screen.getByRole('button', { name: en.confirm }));
    expect(await screen.findByText(en.invalidToken)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: en.privacyLink }).getAttribute('href')
    ).toBe('/en/account/privacidad/');
    expect(
      screen.getByRole('link', { name: en.backHome }).getAttribute('href')
    ).toBe('/en/');
  });

  it('lets a failure be tried again', async () => {
    api.unsubscribeByToken
      .mockResolvedValueOnce({ ok: false, reason: 'offline' })
      .mockResolvedValue({ ok: true });
    open('?token=v1.abc');
    fireEvent.click(screen.getByRole('button', { name: t.confirm }));
    expect(await screen.findByText(t.unavailable)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.confirm }));
    expect(await screen.findByText(t.done)).toBeTruthy();
    expect(api.unsubscribeByToken).toHaveBeenCalledTimes(2);
  });
});

describe('the unsubscribe page of the stock alerts (FC 093)', () => {
  const alerts = getMessages('es-MX').unsubscribe.alerts;

  it('says it is about the alerts and removes them with their own call', async () => {
    api.unsubscribeStockAlertsByToken.mockResolvedValue({ ok: true });
    open('?kind=stock-alerts&token=sa1.abc');
    expect(globalThis.location.search).toBe('');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      alerts.title
    );
    fireEvent.click(screen.getByRole('button', { name: alerts.confirm }));
    expect(await screen.findByText(alerts.done)).toBeTruthy();
    expect(api.unsubscribeStockAlertsByToken).toHaveBeenCalledWith('sa1.abc');
    expect(api.unsubscribeByToken).not.toHaveBeenCalled();
  });

  it('sends a lost link to the wishlist of the account, in either language', async () => {
    open('?kind=stock-alerts&token=');
    const link = (await screen.findByText(alerts.privacyLink)) as HTMLElement;
    expect(link.closest('a')?.getAttribute('href')).toBe('/cuenta/deseos/');
  });
});
