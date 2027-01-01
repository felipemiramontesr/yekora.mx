// @vitest-environment jsdom
/**
 * FC 093 F2 evidence of the heart and of «Avísame» (T2.4): disabled until mounted; a visitor is
 * sent to sign in with the product to come back to; a signed-in person saves and removes, sees the
 * promise of the alert, and is told when the list is full or the change failed; an expired session
 * sends to sign in; a product already in the list shows pressed.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import {
  getEngagementSnapshot,
  markEngagement,
  resetEngagement,
} from '@/lib/account/engagementStore';
import { rememberAlertConfirmation } from '@/lib/account/returnPath';
import {
  clearSessionFirstName,
  saveSessionFirstName,
} from '@/lib/account/sessionHint';
import * as client from '@/lib/api/engagementClient';
import { StockAlertButton } from './StockAlertButton';
import { WishlistButton } from './WishlistButton';

vi.mock('@/lib/api/engagementClient');

const api = vi.mocked(client);
const t = getMessages('es-MX').catalog.product;
const assign = vi.fn();

const heart = () =>
  render(
    <WishlistButton
      slug="tienda"
      productPath="/catalogo/tienda/"
      locale="es-MX"
      texts={t}
    />
  );
const alert = () =>
  render(
    <StockAlertButton
      slug="tienda"
      productPath="/catalogo/tienda/"
      locale="es-MX"
      texts={t}
    />
  );

beforeEach(() => {
  resetEngagement();
  vi.stubGlobal('location', { assign });
  api.listEngagement.mockResolvedValue({ ok: true, data: { items: [] } });
});

afterEach(() => {
  cleanup();
  clearSessionFirstName();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('in the page of a family (FC 148 T1.3)', () => {
  const variant = (waiting?: string) => (
    <WishlistButton
      slug="bota-26"
      productPath="/catalogo/bota/?sku=BOTA-26"
      locale="es-MX"
      texts={t}
      waiting={waiting}
    />
  );

  it('says what is missing and does nothing until a variant is chosen', async () => {
    markEngagement('wishlist', 'bota-26', true);
    const { rerender } = render(variant('Elige talla para guardar'));
    const heart = screen.getByRole('button', {
      name: 'Elige talla para guardar',
    });
    expect(heart.getAttribute('aria-pressed')).toBe('false');
    await act(async () => {});
    expect(heart.hasAttribute('disabled')).toBe(true);
    rerender(variant());
    await waitFor(() => expect(heart.hasAttribute('disabled')).toBe(false));
  });

  it('goes to sign in with the variant chosen and the product to save', async () => {
    render(variant());
    const heart = await screen.findByRole('button', { name: t.saveWish });
    await waitFor(() => expect(heart.hasAttribute('disabled')).toBe(false));
    fireEvent.click(heart);
    expect(assign).toHaveBeenCalledWith(
      '/cuenta/?next=%2Fcatalogo%2Fbota%2F%3Fsku%3DBOTA-26&action=wishlist&product=bota-26'
    );
  });
});

describe('a visitor', () => {
  it('is sent to sign in, carrying the product and what they asked, and no request is made', async () => {
    heart();
    const button = await screen.findByRole('button', { name: t.saveWish });
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
    fireEvent.click(button);
    expect(assign).toHaveBeenCalledWith(
      '/cuenta/?next=%2Fcatalogo%2Ftienda%2F&action=wishlist'
    );
    expect(api.listEngagement).not.toHaveBeenCalled();
    expect(api.addEngagement).not.toHaveBeenCalled();
  });

  it('asks for the alert the same way', async () => {
    alert();
    const button = await screen.findByRole('button', { name: t.alertAsk });
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
    fireEvent.click(button);
    expect(assign).toHaveBeenCalledWith(
      '/cuenta/?next=%2Fcatalogo%2Ftienda%2F&action=stock-alert'
    );
  });
});

describe('a signed-in person', () => {
  beforeEach(() => saveSessionFirstName('Ana'));

  it('saves, shows it pressed, and removes', async () => {
    api.addEngagement.mockResolvedValue({ ok: true, data: { saved: true } });
    api.removeEngagement.mockResolvedValue({ ok: true, data: undefined });
    heart();
    const save = await screen.findByRole('button', { name: t.saveWish });
    await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false));
    fireEvent.click(save);
    const remove = await screen.findByRole('button', { name: t.removeWish });
    expect(remove.getAttribute('aria-pressed')).toBe('true');
    expect(api.addEngagement).toHaveBeenCalledWith('wishlist', 'tienda');
    await waitFor(() => expect(remove.hasAttribute('disabled')).toBe(false));
    fireEvent.click(remove);
    await screen.findByRole('button', { name: t.saveWish });
    expect(api.removeEngagement).toHaveBeenCalledWith('wishlist', 'tienda');
  });

  it('shows pressed what the API already says is saved', async () => {
    api.listEngagement.mockImplementation(async (list) => ({
      ok: true,
      data: {
        items: list === 'wishlist' ? [{ slug: 'tienda', addedAt: 'x' }] : [],
      },
    }));
    heart();
    expect(
      (await screen.findByRole('button', { name: t.removeWish })).getAttribute(
        'aria-pressed'
      )
    ).toBe('true');
  });

  it('promises the e-mail once the alert is on, and names the button by what it does', async () => {
    api.addEngagement.mockResolvedValue({ ok: true, data: { saved: true } });
    alert();
    const ask = await screen.findByRole('button', { name: t.alertAsk });
    await waitFor(() => expect(ask.hasAttribute('disabled')).toBe(false));
    fireEvent.click(ask);
    expect(await screen.findByText(t.alertConfirmed)).toBeTruthy();
    expect(screen.getByRole('button', { name: t.alertActive })).toBeTruthy();
    expect(api.addEngagement).toHaveBeenCalledWith('stock-alerts', 'tienda');
  });

  it.each([
    ['ENGAGEMENT_CAP_REACHED', t.alertFull],
    ['ENGAGEMENT_PRODUCT_INELIGIBLE', t.engagementError],
    ['offline', t.engagementError],
  ] as const)('says why when the API answers %s', async (reason, words) => {
    api.addEngagement.mockResolvedValue({ ok: false, reason });
    alert();
    const ask = await screen.findByRole('button', { name: t.alertAsk });
    await waitFor(() => expect(ask.hasAttribute('disabled')).toBe(false));
    fireEvent.click(ask);
    expect(await screen.findByText(words)).toBeTruthy();
    expect(getEngagementSnapshot()['stock-alerts'].has('tienda')).toBe(false);
  });

  it('says the promise of the e-mail on arriving with the alert saved by the sign-in', async () => {
    rememberAlertConfirmation();
    alert();
    expect(await screen.findByText(t.alertConfirmed)).toBeTruthy();
    cleanup();
    alert();
    await screen.findByRole('button', { name: t.alertAsk });
    expect(screen.queryByText(t.alertConfirmed)).toBeNull();
  });

  it('tells a failed heart to a screen reader only, without moving the card', async () => {
    api.addEngagement.mockResolvedValue({
      ok: false,
      reason: 'ENGAGEMENT_CAP_REACHED',
    });
    heart();
    const save = await screen.findByRole('button', { name: t.saveWish });
    await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false));
    fireEvent.click(save);
    const said = await screen.findByText(t.wishFull);
    expect(said.className).toBe('sr-only');
  });

  it('sends to sign in when the session turned out to be expired', async () => {
    api.addEngagement.mockResolvedValue({
      ok: false,
      reason: 'SESSION_INVALID_OR_EXPIRED',
    });
    heart();
    const save = await screen.findByRole('button', { name: t.saveWish });
    await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false));
    fireEvent.click(save);
    await waitFor(() => expect(assign).toHaveBeenCalled());
  });

  it('follows a change made elsewhere on the page', async () => {
    heart();
    await screen.findByRole('button', { name: t.saveWish });
    act(() => markEngagement('wishlist', 'tienda', true));
    expect(
      await screen.findByRole('button', { name: t.removeWish })
    ).toBeTruthy();
  });
});
