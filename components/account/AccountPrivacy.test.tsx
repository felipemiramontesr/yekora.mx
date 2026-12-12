// @vitest-environment jsdom
/**
 * FC 080 F3 evidence: the four cards of «Privacidad» (T0.5): the copy of one's data, the consent
 * that starts off (T2.3), the way to correct each datum and the cancellation with what it asks and
 * what it says back (T1.3b, T2.7), in both languages.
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
import { forgetSession } from '@/lib/account/headerSession';
import * as client from '@/lib/api/accountPrivacyClient';
import { readTwoFactor } from '@/lib/api/accountSecurityClient';
import { AccountPrivacy } from './AccountPrivacy';

vi.mock('@/lib/api/accountPrivacyClient', () => ({
  cancelAccount: vi.fn(),
  downloadData: vi.fn(),
  readPreferences: vi.fn(),
  savePreferences: vi.fn(),
}));
vi.mock('@/lib/api/accountSecurityClient', () => ({ readTwoFactor: vi.fn() }));
vi.mock('@/lib/account/headerSession', () => ({ forgetSession: vi.fn() }));

const api = vi.mocked(client);
const factor = vi.mocked(readTwoFactor);
const ok = <T,>(data: T) => ({ ok: true as const, data }) as never;
const no = (reason: unknown) => ({ ok: false as const, reason }) as never;

const OFF = { marketingOptIn: false, consentedAt: null };
const ON = {
  success: true,
  marketingOptIn: true,
  consentedAt: '2026-11-28T18:00:00.000Z',
};
const TYPED = 'Ruta-Nevado7#Sur';
const PHRASE = 'ELIMINAR MI CUENTA';

const assign = vi.fn();
const navigate = vi.fn();
const createObjectURL = vi.fn((content: Blob) => `blob:${content.size}`);
const revokeObjectURL = vi.fn();

beforeEach(() => {
  // jsdom has no <dialog> methods and no object URLs.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  vi.resetAllMocks();
  createObjectURL.mockReturnValue('blob:copy');
  URL.createObjectURL = createObjectURL as typeof URL.createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  vi.stubGlobal('location', { assign });
  api.readPreferences.mockResolvedValue(ok(OFF));
  factor.mockResolvedValue(ok({ enabled: false, mandatory: false }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const account = (locale: Locale = 'es-MX') => getMessages(locale).account;
const words = () => account().privacy;

async function open(locale: Locale = 'es-MX') {
  render(
    <AccountPrivacy
      messages={account(locale)}
      locale={locale}
      area={locale === 'en' ? '/en/account/' : '/cuenta/'}
      onNavigate={navigate}
    />
  );
  await screen.findByRole('switch');
}

const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { selector: 'input' }), {
    target: { value },
  });

describe('«Privacidad» of the account (FC 080 F3, T0.5)', () => {
  it.each(['es-MX', 'en'] as const)(
    'shows the four cards, the consent off (%s)',
    async (locale) => {
      await open(locale);
      const texts = account(locale).privacy;
      for (const title of [
        texts.copy.title,
        texts.consent.title,
        texts.correction.title,
        texts.cancel.title,
      ]) {
        expect(screen.getByRole('region', { name: title })).toBeTruthy();
      }
      expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe(
        'false'
      );
      expect(screen.getByText(texts.consent.off)).toBeTruthy();
      expect(screen.getByText(texts.cancel.kept)).toBeTruthy();
    }
  );

  it('sends to where each datum is corrected, without reloading', async () => {
    await open();
    const link = screen.getByRole('link', { name: words().correction.profile });
    expect(link.getAttribute('href')).toBe('/cuenta/datos/');
    fireEvent.click(link);
    expect(navigate).toHaveBeenCalledWith({
      tab: 'profile',
      orderNumber: null,
    });
    fireEvent.click(
      screen.getByRole('link', { name: words().correction.fiscal })
    );
    expect(navigate).toHaveBeenLastCalledWith({
      tab: 'fiscal',
      orderNumber: null,
    });
  });
});

describe('the copy of one’s data (FC 080 T1.2)', () => {
  it('hands the browser a file with what the API answered', async () => {
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    api.downloadData.mockResolvedValue(ok({ profile: { email: 'a@b.mx' } }));
    await open();
    press(words().copy.button);
    expect(screen.getByText(words().copy.preparing)).toBeTruthy();
    press(words().copy.button);
    const done = words().copy.done.replace('{file}', words().copy.fileName);
    await screen.findByText(done);
    fireEvent.click(screen.getByRole('button', { name: words().dismiss }));
    expect(screen.queryByText(done)).toBeNull();
    expect(api.downloadData).toHaveBeenCalledOnce();
    const [[content]] = createObjectURL.mock.calls;
    expect(await content.text()).toContain('a@b.mx');
    expect(click).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:copy');
    click.mockRestore();
  });

  it('says why there is no file', async () => {
    api.downloadData.mockResolvedValue(no('EXPORT_RATE_LIMIT_EXCEEDED'));
    await open();
    press(words().copy.button);
    expect((await screen.findByRole('alert')).textContent).toBe(
      words().errors.EXPORT_RATE_LIMIT_EXCEEDED
    );
    expect(createObjectURL).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: words().dismiss }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the consent to marketing mail (FC 080 T1.1, T2.3)', () => {
  it('is given with the switch and says when', async () => {
    api.savePreferences.mockResolvedValue(ok(ON));
    await open();
    fireEvent.click(screen.getByRole('switch'));
    expect(screen.getByText(words().consent.workingNotice)).toBeTruthy();
    fireEvent.click(screen.getByRole('switch'));
    await screen.findByText(words().consent.turnedOn);
    expect(screen.getByText(new RegExp(words().consent.on))).toBeTruthy();
    expect(api.savePreferences).toHaveBeenCalledOnce();
    expect(api.savePreferences).toHaveBeenCalledWith(true);
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe(
      'true'
    );
    expect(screen.getByText(/Respuesta del 28 nov 2026/)).toBeTruthy();
    // Turning it off again says so as well.
    api.savePreferences.mockResolvedValue(ok(OFF));
    fireEvent.click(screen.getByRole('switch'));
    await screen.findByText(words().consent.turnedOff);
  });

  it('keeps what it was when the answer cannot be stored or read', async () => {
    api.savePreferences.mockResolvedValue(no('offline'));
    await open();
    fireEvent.click(screen.getByRole('switch'));
    expect((await screen.findByRole('alert')).textContent).toBe(
      words().errors.offline
    );
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe(
      'false'
    );
    fireEvent.click(screen.getByRole('button', { name: words().dismiss }));
    expect(screen.queryByRole('alert')).toBeNull();
    cleanup();
    api.readPreferences.mockResolvedValue(no('timeout'));
    render(
      <AccountPrivacy
        messages={account()}
        locale="es-MX"
        area="/cuenta/"
        onNavigate={navigate}
      />
    );
    await screen.findByText(words().errors.timeout);
    expect(screen.queryByRole('switch')).toBeNull();
  });
});

describe('cancelling the account (FC 080 T1.3b, T2.7)', () => {
  const cancel = () => words().cancel;

  async function openDialog() {
    await open();
    fireEvent.click(await screen.findByRole('button', { name: cancel().open }));
    return screen.getByRole('dialog');
  }

  const confirm = () => screen.getByRole('button', { name: cancel().confirm });
  const fill = () => {
    type(cancel().password, TYPED);
    type(cancel().phrase, PHRASE);
  };

  it('asks for the password and the words, cancels, forgets who was signed in and offers the store', async () => {
    api.cancelAccount.mockResolvedValue(ok({ success: true }));
    const dialog = await openDialog();
    expect(within(dialog).getByText(cancel().deleted)).toBeTruthy();
    expect(within(dialog).queryByLabelText(cancel().code)).toBeNull();
    expect(confirm().hasAttribute('disabled')).toBe(true);
    fill();
    fireEvent.click(confirm());
    await screen.findByText(cancel().done);
    // The confirmation stays until it is closed; the way home stays after it.
    fireEvent.click(screen.getByRole('button', { name: words().dismiss }));
    expect(screen.queryByText(cancel().done)).toBeNull();
    expect(api.cancelAccount).toHaveBeenCalledWith({
      currentPassword: TYPED,
      confirmationPhrase: PHRASE,
    });
    // Not yet: forgetting it now would swap the area for the sign-in form.
    expect(forgetSession).not.toHaveBeenCalled();
    press(cancel().home);
    expect(forgetSession).toHaveBeenCalledOnce();
    expect(assign).toHaveBeenCalledWith('/');
    // Leaving the message any other way forgets it too.
    cleanup();
    expect(forgetSession).toHaveBeenCalledTimes(2);
  });

  it('asks the second factor of an account that has it, and goes home in English', async () => {
    factor.mockResolvedValue(ok({ enabled: true, mandatory: false }));
    api.cancelAccount.mockResolvedValue(ok({ success: true }));
    await open('en');
    const texts = account('en').privacy.cancel;
    fireEvent.click(await screen.findByRole('button', { name: texts.open }));
    type(texts.password, TYPED);
    type(texts.phrase, PHRASE);
    const send = screen.getByRole('button', { name: texts.confirm });
    expect(send.hasAttribute('disabled')).toBe(true);
    type(texts.code, '123456');
    fireEvent.click(send);
    await screen.findByText(texts.done);
    expect(api.cancelAccount).toHaveBeenCalledWith({
      currentPassword: TYPED,
      totpCode: '123456',
      confirmationPhrase: PHRASE,
    });
    press(texts.home);
    expect(assign).toHaveBeenCalledWith('/en/');
  });

  it('says a refusal, or what is still open of the account, and closes with «Conservar»', async () => {
    api.cancelAccount.mockResolvedValueOnce(no('INVALID_CURRENT_PASSWORD'));
    api.cancelAccount.mockResolvedValue(
      no({
        pending: {
          hasActiveOrders: true,
          hasOpenReturns: false,
          hasPendingInvoices: true,
        },
      })
    );
    await openDialog();
    fill();
    fireEvent.click(confirm());
    await screen.findByText(words().errors.INVALID_CURRENT_PASSWORD);
    fireEvent.click(screen.getByRole('button', { name: words().dismiss }));
    expect(
      screen.queryByText(words().errors.INVALID_CURRENT_PASSWORD)
    ).toBeNull();
    fireEvent.click(confirm());
    expect(screen.getByText(cancel().workingNotice)).toBeTruthy();
    const open = [words().stillOpen.orders, words().stillOpen.invoices].join(
      ', '
    );
    await screen.findByText(words().stillOpen.intro.replace('{list}', open));
    expect(forgetSession).not.toHaveBeenCalled();
    press(cancel().keep);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is not offered to staff, nor when the account cannot be read', async () => {
    factor.mockResolvedValue(ok({ enabled: true, mandatory: true }));
    await open();
    await screen.findByText(cancel().staff);
    expect(screen.queryByRole('button', { name: cancel().open })).toBeNull();
    cleanup();
    factor.mockResolvedValue(no('offline'));
    await open();
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(words().errors.unknown)
    );
    expect(screen.queryByRole('button', { name: cancel().open })).toBeNull();
  });
});
