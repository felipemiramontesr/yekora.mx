// @vitest-environment jsdom
/**
 * FC 079 F3 evidence: the four cards of «Seguridad» (T0.4, T0.5): what each shows, what each asks
 * of the API and what it says back, in both languages.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages, type Locale } from '@/app/i18n';
import type { MeResponse } from '@/lib/account/authTypes';
import * as client from '@/lib/api/accountSecurityClient';
import { AccountSecurity } from './AccountSecurity';

vi.mock('@/lib/api/accountSecurityClient', () => ({
  changePassword: vi.fn(),
  closeOtherSessions: vi.fn(),
  closeSession: vi.fn(),
  disableTotp: vi.fn(),
  enableTotp: vi.fn(),
  forgetAllDevices: vi.fn(),
  forgetDevice: vi.fn(),
  listDevices: vi.fn(),
  listSessions: vi.fn(),
  readTwoFactor: vi.fn(),
  regenerateBackupCodes: vi.fn(),
  setupTotp: vi.fn(),
}));

const api = vi.mocked(client);
const ok = <T,>(data: T) => ({ ok: true as const, data }) as never;
const no = (reason: string) => ({ ok: false as const, reason }) as never;
const DONE = ok({ success: true });

const USER = {
  id: 'f0000000-0000-4000-8000-000000000001',
  email: 'ana@example.test',
  fullName: 'Ana Prueba',
  roles: ['customer'],
  permissions: ['account:self'],
} as MeResponse;

const AT = '2026-11-20T18:00:00.000Z';
const SESSIONS = {
  items: [
    {
      id: 'a'.repeat(64),
      isCurrent: true,
      ip: '192.0.2.1',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130 Safari/537 Edg/130',
      createdAt: AT,
    },
    {
      id: 'b'.repeat(64),
      isCurrent: false,
      ip: null,
      userAgent: null,
      createdAt: AT,
    },
  ],
};
const DEVICES = {
  items: [
    {
      id: 7,
      ip: null,
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/131',
      createdAt: AT,
      expiresAt: '2026-12-20T18:00:00.000Z',
    },
  ],
};
const CODES = {
  backupCodes: Array.from({ length: 8 }, (_, index) => `1000000${index}`),
};
const TYPED = 'Cumbre-Alta9$Norte';

const close = vi.fn(function (this: HTMLDialogElement) {
  this.removeAttribute('open');
});

beforeEach(() => {
  // jsdom has no <dialog> methods.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = close;
  vi.resetAllMocks();
  api.listSessions.mockResolvedValue(ok(SESSIONS));
  api.listDevices.mockResolvedValue(ok(DEVICES));
  api.readTwoFactor.mockResolvedValue(ok({ enabled: false, mandatory: false }));
});
afterEach(cleanup);

const texts = (locale: Locale = 'es-MX') =>
  getMessages(locale).account.security;

async function open(locale: Locale = 'es-MX') {
  render(
    <AccountSecurity
      messages={getMessages(locale).account}
      locale={locale}
      user={USER}
    />
  );
  await screen.findByText(texts(locale).sessions.current);
}

const card = (name: string) => within(screen.getByRole('region', { name }));
const press = (name: string | RegExp, scope = screen as typeof screen) =>
  fireEvent.click(scope.getByRole('button', { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { selector: 'input' }), {
    target: { value },
  });
/** A text of the page with the signed-in account in it. */
const ofAna = (text: string) => text.replace('{email}', USER.email);
const dismiss = () =>
  fireEvent.click(screen.getByRole('button', { name: texts().dismiss }));
const said = (text: string) =>
  waitFor(() => expect(screen.getByText(text)).toBeTruthy());

describe('«Seguridad» of the account (FC 079 F3, T0.5)', () => {
  it.each(['es-MX', 'en'] as const)(
    'shows the four cards with the 30 days and the way out of a lost authenticator (%s)',
    async (locale) => {
      await open(locale);
      const words = texts(locale);
      for (const title of [
        words.password.title,
        words.sessions.title,
        words.devices.title,
        words.twoFactor.title,
      ]) {
        expect(screen.getByRole('region', { name: title })).toBeTruthy();
      }
      expect(screen.getByText(words.twoFactor.remembered)).toBeTruthy();
      expect(screen.getByText(words.twoFactor.lost)).toBeTruthy();
      expect(screen.getByText('Edge · Windows')).toBeTruthy();
      expect(screen.getByText('Firefox · Linux')).toBeTruthy();
      expect(screen.getByText(words.unknownDevice)).toBeTruthy();
      expect(screen.getByText(/IP 192\.0\.2\.1/)).toBeTruthy();
    }
  );

  it('says why a list could not be read', async () => {
    api.listSessions.mockResolvedValue(no('offline'));
    api.listDevices.mockResolvedValue(no('offline'));
    api.readTwoFactor.mockResolvedValue(no('timeout'));
    render(
      <AccountSecurity
        messages={getMessages('es-MX').account}
        locale="es-MX"
        user={USER}
      />
    );
    await said(texts().errors.offline);
    expect(screen.getAllByText(texts().loading)).toHaveLength(3);
  });
});

describe('the password card (FC 079 T1.1a, T1.1b)', () => {
  const words = () => texts().password;

  function fill() {
    type(words().current, 'la de antes');
    type(words().new, TYPED);
    type(words().repeat, TYPED);
  }

  it('turns the button on only when every rule is met, changes and reads the lists again', async () => {
    api.changePassword.mockResolvedValue(DONE);
    await open();
    const button = screen.getByRole('button', { name: words().submit });
    expect(button.hasAttribute('disabled')).toBe(true);
    fill();
    expect(button.hasAttribute('disabled')).toBe(false);
    fireEvent.click(button);
    expect(screen.getByText(ofAna(words().workingNotice))).toBeTruthy();
    await said(ofAna(words().done));
    dismiss();
    expect(screen.queryByText(ofAna(words().done))).toBeNull();
    expect(api.changePassword).toHaveBeenCalledWith({
      currentPassword: 'la de antes',
      newPassword: TYPED,
      confirmPassword: TYPED,
    });
    expect((screen.getByLabelText(words().new) as HTMLInputElement).value).toBe(
      ''
    );
    expect(api.listSessions).toHaveBeenCalledTimes(2);
  });

  it('keeps what was typed and names the refusal', async () => {
    api.changePassword.mockResolvedValue(no('INVALID_CURRENT_PASSWORD'));
    await open();
    fill();
    press(words().submit);
    expect((await screen.findByRole('alert')).textContent).toBe(
      texts().errors.INVALID_CURRENT_PASSWORD
    );
    expect((screen.getByLabelText(words().new) as HTMLInputElement).value).toBe(
      TYPED
    );
  });
});

describe('the sessions and devices cards (FC 079 T1.2)', () => {
  it('closes one session, then all the others', async () => {
    api.closeSession.mockResolvedValue(DONE);
    api.closeOtherSessions.mockResolvedValue(DONE);
    await open();
    press(new RegExp(`^${texts().sessions.close}:`));
    // The session closed is named by its device, while it closes and once it did.
    expect(
      screen.getByText(
        texts().sessions.closingNotice.replace(
          '{device}',
          texts().unknownDevice
        )
      )
    ).toBeTruthy();
    await said(
      texts().sessions.closed.replace('{device}', texts().unknownDevice)
    );
    expect(api.closeSession).toHaveBeenCalledWith('b'.repeat(64));
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: texts().sessions.closeOthers })
          .hasAttribute('disabled')
      ).toBe(false)
    );
    press(texts().sessions.closeOthers);
    await said(texts().sessions.closedOthers);
    expect(api.closeOtherSessions).toHaveBeenCalledOnce();
  });

  it('forgets one device, then all, and says a refusal', async () => {
    api.forgetDevice.mockResolvedValue(no('DEVICE_NOT_FOUND'));
    api.forgetAllDevices.mockResolvedValue(DONE);
    await open();
    await screen.findByText('Firefox · Linux');
    press(new RegExp(`^${texts().devices.forget}:`));
    await said(texts().errors.DEVICE_NOT_FOUND);
    expect(api.forgetDevice).toHaveBeenCalledWith(7);
    expect(screen.getByRole('alert').textContent).toBe(
      texts().errors.DEVICE_NOT_FOUND
    );
    dismiss();
    expect(screen.queryByRole('alert')).toBeNull();
    api.listDevices.mockResolvedValue(ok({ items: [] }));
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: texts().devices.forgetAll })
          .hasAttribute('disabled')
      ).toBe(false)
    );
    press(texts().devices.forgetAll);
    await said(texts().devices.empty);
    expect(screen.getByText(texts().devices.forgottenAll)).toBeTruthy();
  });

  it('offers nothing to close with only the session in use', async () => {
    api.listSessions.mockResolvedValue(ok({ items: [SESSIONS.items[0]] }));
    await open();
    expect(
      screen.queryByRole('button', { name: texts().sessions.closeOthers })
    ).toBeNull();
  });
});

describe('the second factor card (FC 079 T1.3, T1.4, T0.4)', () => {
  const words = () => texts().twoFactor;
  const account = () => getMessages('es-MX').account;
  const on = (mandatory = false) =>
    api.readTwoFactor.mockResolvedValue(ok({ enabled: true, mandatory }));
  const secret = {
    secret: 'ABCDEF234567',
    otpauthUri: 'otpauth://totp/Yekora:ana?secret=ABCDEF234567',
  };

  it('links an authenticator and shows the codes once, closed only by their button', async () => {
    api.setupTotp.mockResolvedValue(ok(secret));
    api.enableTotp.mockResolvedValueOnce(no('INVALID_TOTP_CODE'));
    api.enableTotp.mockResolvedValue(ok(CODES));
    await open();
    await screen.findByText(words().off);
    press(words().enable);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(secret.secret)).toBeTruthy();
    expect(
      within(dialog).getByRole('img', { name: account().enroll.qrAlt })
    ).toBeTruthy();
    type(account().enroll.label, '123456');
    press(account().enroll.submit, within(screen.getByRole('dialog')) as never);
    expect((await screen.findByRole('alert')).textContent).toBe(
      texts().errors.INVALID_TOTP_CODE
    );
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: texts().dismiss,
      })
    );
    expect(screen.queryByRole('alert')).toBeNull();
    on();
    press(account().enroll.submit, within(screen.getByRole('dialog')) as never);
    const codes = await screen.findByRole('list', {
      name: account().backup.listLabel,
    });
    expect(within(codes).getAllByRole('listitem')).toHaveLength(8);
    expect(screen.getByText(ofAna(words().enabled))).toBeTruthy();
    expect(close).toHaveBeenCalled();
    // Escape does not lose codes that are shown only once.
    fireEvent(screen.getByRole('dialog'), new Event('cancel'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    press(account().backup.continue);
    expect(screen.queryByRole('dialog')).toBeNull();
    await screen.findByText(words().on);
  });

  it('closes the dialog with Escape or «Cancelar», and says why it could not start', async () => {
    api.setupTotp.mockResolvedValueOnce(no('rate_limited'));
    api.setupTotp.mockResolvedValue(ok(secret));
    await open();
    await screen.findByText(words().off);
    press(words().enable);
    expect(screen.getByText(words().preparingNotice)).toBeTruthy();
    await said(texts().errors.rate_limited);
    dismiss();
    expect(screen.queryByText(texts().errors.rate_limited)).toBeNull();
    press(words().enable);
    fireEvent(await screen.findByRole('dialog'), new Event('cancel'));
    expect(screen.queryByRole('dialog')).toBeNull();
    press(words().enable);
    await screen.findByRole('dialog');
    press(texts().cancel);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks for the secret once while the first request is still out', async () => {
    api.setupTotp.mockReturnValue(new Promise(() => {}) as never);
    await open();
    await screen.findByText(words().off);
    press(words().enable);
    press(words().enable);
    expect(api.setupTotp).toHaveBeenCalledOnce();
  });

  it('turns it off with the password and a code', async () => {
    on();
    api.disableTotp.mockResolvedValueOnce(no('INVALID_2FA_CODE'));
    api.disableTotp.mockResolvedValue(DONE);
    await open();
    await screen.findByText(words().on);
    press(words().disable.open);
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(
      dialog.getByLabelText(texts().password.current, { selector: 'input' }),
      { target: { value: 'secreta' } }
    );
    type(words().disable.code, '12345678');
    press(words().disable.submit);
    expect((await screen.findByRole('alert')).textContent).toBe(
      texts().errors.INVALID_2FA_CODE
    );
    api.readTwoFactor.mockResolvedValue(
      ok({ enabled: false, mandatory: false })
    );
    press(words().disable.submit);
    expect(screen.getByText(ofAna(words().disable.workingNotice))).toBeTruthy();
    await said(ofAna(words().disable.done));
    expect(api.disableTotp).toHaveBeenLastCalledWith({
      password: 'secreta',
      code: '12345678',
    });
    await screen.findByText(words().off);
  });

  it('creates new codes with the password; staff cannot turn it off', async () => {
    on(true);
    api.regenerateBackupCodes.mockResolvedValueOnce(
      no('INVALID_CURRENT_PASSWORD')
    );
    api.regenerateBackupCodes.mockResolvedValue(ok(CODES));
    await open();
    await screen.findByText(words().mandatory);
    expect(
      screen.queryByRole('button', { name: words().disable.open })
    ).toBeNull();
    press(words().codes.open);
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(
      dialog.getByLabelText(texts().password.current, { selector: 'input' }),
      { target: { value: 'secreta' } }
    );
    press(words().codes.submit);
    await screen.findByRole('alert');
    // A refusal inside the dialog is closed there.
    fireEvent.click(dialog.getByRole('button', { name: texts().dismiss }));
    expect(screen.queryByRole('alert')).toBeNull();
    press(words().codes.submit);
    expect(screen.getByText(ofAna(words().codes.workingNotice))).toBeTruthy();
    await screen.findByText(CODES.backupCodes[0]);
    expect(screen.getByText(ofAna(words().codes.done))).toBeTruthy();
    expect(api.regenerateBackupCodes).toHaveBeenLastCalledWith('secreta');
  });

  it('keeps the card of the password apart from the dialogs', async () => {
    await open();
    expect(
      card(texts().password.title).getByLabelText(texts().password.current, {
        selector: 'input',
      })
    ).toBeTruthy();
  });
});
