// @vitest-environment jsdom
/**
 * FC 078 and FC 122 evidence of the header indicator (FC 122 T1.1, T2.1): a visitor sees nothing,
 * an account with a default address sees its place and can open the dialog, an account with no
 * address gets a link, and the box is held while a hinted account is confirmed.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages, type Locale } from '@/app/i18n';
import { DeliveryIndicator } from './DeliveryIndicator';
import { useHeaderAccount } from './useHeaderAccount';

vi.mock('./useHeaderAccount', () => ({ useHeaderAccount: vi.fn() }));
vi.mock('./DeliveryLocationModal', () => ({
  DeliveryLocationModal: ({ onClose }: { onClose: () => void }) => (
    <button type="button" onClick={onClose}>
      dialog of an account
    </button>
  ),
}));
const account = vi.mocked(useHeaderAccount);
const USER = {
  id: 'b0000000-0000-4000-8000-000000000001',
  email: 'ana@example.test',
  fullName: 'Ana Karen Flores',
  roles: ['customer'],
  permissions: ['account:self'],
};

const indicator = (locale: Locale = 'es-MX') => (
  <DeliveryIndicator
    accountHref="/cuenta/"
    locale={locale}
    messages={getMessages(locale).header.delivery}
  />
);
const show = (locale: Locale = 'es-MX') => render(indicator(locale));
const trigger = () => screen.getAllByRole('button')[0];

beforeEach(() => {
  account.mockReturnValue({ firstName: null, user: null });
});
afterEach(cleanup);

describe('delivery indicator of the header (FC 078, FC 122)', () => {
  it('shows a visitor nothing at all: no box, no strip, no postal code (T1.1 ⊥⊥)', () => {
    const { container } = show();
    expect(container.innerHTML).toBe('');
  });

  it('shows the first name, the state and the postal code of the account (T1.1 ⊤⊤)', () => {
    account.mockReturnValue({
      firstName: 'Ana',
      user: { ...USER, postalCode: '98000' },
    });
    show();
    expect(trigger().textContent).toContain('Enviar a Ana');
    expect(trigger().getAttribute('aria-haspopup')).toBe('dialog');
    expect(screen.getByText('Zac. 98000').getAttribute('aria-hidden')).toBe(
      'true'
    );
    expect(screen.getByText('Zacatecas 98000')).toBeTruthy();
    expect(screen.queryByText(/dialog of/)).toBeNull();
  });

  it('opens the dialog when asked and gives the focus back when it closes', () => {
    account.mockReturnValue({
      firstName: 'Ana',
      user: { ...USER, postalCode: '06600' },
    });
    show();
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText('dialog of an account'));
    expect(screen.queryByText(/dialog of/)).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it.each([
    ['es-MX', '06600', 'CDMX 06600', 'Ciudad de México 06600'],
    ['en', '50000', 'Edomex 50000', 'State of Mexico 50000'],
  ])(
    'names the state of the account in the page language (%s %s)',
    (locale, postalCode, shown, spoken) => {
      account.mockReturnValue({
        firstName: 'Ana',
        user: { ...USER, postalCode },
      });
      show(locale as Locale);
      expect(
        screen.getByText(shown, { selector: '[aria-hidden]' })
      ).toBeTruthy();
      expect(screen.getByText(spoken, { selector: '.sr-only' })).toBeTruthy();
    }
  );

  it('shows a code of no known state as it is', () => {
    account.mockReturnValue({
      firstName: 'Ana',
      user: { ...USER, postalCode: '00000' },
    });
    show();
    expect(screen.getByText('00000', { selector: '.sr-only' })).toBeTruthy();
  });

  it.each([
    ['es-MX', 'Agrega tu dirección'],
    ['en', 'Add your address'],
  ])(
    'links an account with no address to its addresses (T1.1 ⊤⊥, %s)',
    (locale, text) => {
      account.mockReturnValue({
        firstName: null,
        user: { ...USER, postalCode: null },
      });
      show(locale as Locale);
      const link = screen.getByRole('link');
      expect(link.getAttribute('href')).toBe('/cuenta/');
      expect(link.textContent).toContain(text);
      expect(screen.queryByRole('button')).toBeNull();
    }
  );

  it('holds its box while a hinted account is being confirmed', () => {
    account.mockReturnValue({ firstName: 'Ana', user: null });
    show();
    expect(trigger().textContent).toContain('Enviar a Ana');
    expect(trigger().hasAttribute('disabled')).toBe(true);
    expect(trigger().querySelector('span.h-4')).toBeTruthy();
  });

  it('is prerendered as a held box, kept out of the layout of a visitor by the stylesheet', () => {
    const html = renderToStaticMarkup(indicator());
    expect(html).toContain('data-session-only');
    expect(html).toContain('disabled=""');
    expect(html).toContain('h-4 w-16');
  });
});
