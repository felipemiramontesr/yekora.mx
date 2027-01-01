// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import { listLocations } from '@/lib/api/locationsClient';
import type { OrderDetail } from '@/lib/account/orderTypes';
import {
  cancelAccountOrder,
  confirm,
  enroll,
  forgetDevice,
  forgotPassword,
  listOrders,
  login,
  logout,
  me,
  readOrder,
  register,
  resetPassword,
  checkReset,
  verify,
} from '@/lib/api/accountClient';
import { listAddresses, updateProfile } from '@/lib/api/accountDataClient';
import {
  inviteStaffUser,
  listStaffRoles,
  listStaffUsers,
  resendStaffInvite,
  updateStaffUser,
} from '@/lib/api/staffClient';
import {
  deliverOrder,
  prepareOrder,
  resolveOrderReview,
  shipOrder,
} from '@/lib/api/fulfillmentClient';
import { listPaymentMethods } from '@/lib/api/paymentMethodsClient';
import { readShift } from '@/lib/api/posClient';
import {
  listBuyerReturns,
  listReturns,
  requestReturn,
} from '@/lib/api/returnsClient';
import { listStock } from '@/lib/api/inventoryClient';
import { listCrmTags, listCustomers } from '@/lib/api/crmClient';
import { listCampaigns, readDeliverability } from '@/lib/api/campaignsClient';
import { listMailTemplates } from '@/lib/api/mailTemplatesClient';
import { previewRetention } from '@/lib/api/retentionClient';
import {
  readModeHistory,
  readPaymentsHealth,
} from '@/lib/api/operationsClient';
import { listPromotions } from '@/lib/api/pricingClient';
import { readShippingAdmin } from '@/lib/api/shippingAdminClient';
import { sessionRequest } from '@/lib/api/http';
import { fill } from '@/lib/catalog/format';
import { navigateAccount } from '@/lib/account/scrollManager';
import { preloadConsole } from '@/lib/account/preloadConsoles';
import { z } from 'zod';
import { AccountView } from '../views/AccountView';
import { AccountApp } from './AccountApp';
import { RegisterForm } from './AccountForms';

vi.mock('@/lib/api/accountClient', () => ({
  register: vi.fn(),
  login: vi.fn(),
  verify: vi.fn(),
  enroll: vi.fn(),
  confirm: vi.fn(),
  forgetDevice: vi.fn(),
  me: vi.fn(),
  logout: vi.fn(),
  listOrders: vi.fn(),
  readOrder: vi.fn(),
  cancelAccountOrder: vi.fn(),
  forgotPassword: vi.fn(),
  resetPassword: vi.fn(),
  checkReset: vi.fn(),
}));

// FC 103 T2.2: the real early loading, watched to see what the area asks it for.
vi.mock('@/lib/account/preloadConsoles', async (original) => {
  const real = await original<typeof import('@/lib/account/preloadConsoles')>();
  return { ...real, preloadConsole: vi.fn(real.preloadConsole) };
});
vi.mock('@/lib/api/accountDataClient', () => ({
  listAddresses: vi.fn(),
  updateProfile: vi.fn(),
  createAddress: vi.fn(),
  updateAddress: vi.fn(),
  deleteAddress: vi.fn(),
}));

vi.mock('@/lib/api/paymentMethodsClient', () => ({
  listPaymentMethods: vi.fn(),
  settlePaymentMethods: vi.fn(),
  startPaymentMethodSetup: vi.fn(),
  detachPaymentMethod: vi.fn(),
}));

vi.mock('@/lib/api/staffClient', () => ({
  listStaffUsers: vi.fn(),
  listStaffRoles: vi.fn(),
  inviteStaffUser: vi.fn(),
  resendStaffInvite: vi.fn(),
  updateStaffUser: vi.fn(),
}));

vi.mock('@/lib/api/fulfillmentClient', () => ({
  prepareOrder: vi.fn(),
  shipOrder: vi.fn(),
  deliverOrder: vi.fn(),
  resolveOrderReview: vi.fn(),
}));

vi.mock('@/lib/api/invoiceClient', async (original) => ({
  ...(await original<typeof import('@/lib/api/invoiceClient')>()),
  readFiscalProfile: vi.fn(async () => ({
    ok: false,
    reason: 'FISCAL_PROFILE_NOT_FOUND',
  })),
  listInvoiceQueue: vi.fn(async () => ({
    ok: true,
    data: { items: [], total: 0, page: 1, pageSize: 50 },
  })),
}));
vi.mock('@/lib/api/accountSecurityClient', () => {
  // The section reads its three lists on opening; here it only has to appear.
  const nothing = async () => ({ ok: false, reason: 'offline' });
  return {
    listSessions: nothing,
    listDevices: nothing,
    readTwoFactor: nothing,
  };
});
vi.mock('@/lib/api/accountPrivacyClient', () => ({
  // The section reads the consent on opening; here it only has to appear.
  readPreferences: async () => ({ ok: false, reason: 'offline' }),
}));
vi.mock('@/lib/api/posClient', () => ({
  readShift: vi.fn(),
  openTill: vi.fn(),
  moveTillCash: vi.fn(),
  closeTill: vi.fn(),
  listCounterProducts: vi.fn(),
  sell: vi.fn(),
  readReceipt: vi.fn(),
}));

vi.mock('@/lib/api/returnsClient', () => ({
  listBuyerReturns: vi.fn(),
  listReturns: vi.fn(),
  requestReturn: vi.fn(),
  prepareReturn: vi.fn(),
  confirmReturn: vi.fn(),
}));

vi.mock('@/lib/api/locationsClient', () => ({
  // The consoles ask for the stores on opening; here one store is enough (FC 131).
  listLocations: vi.fn(async () => ({
    ok: true,
    data: {
      items: [
        {
          id: 4,
          code: 'BODEGA',
          name: 'Bodega',
          isWebFulfillment: true,
          isActive: true,
        },
      ],
    },
  })),
  listLocationDirectory: vi.fn(async () => ({
    ok: true,
    data: { items: [{ id: 4, code: 'BODEGA', name: 'Bodega' }] },
  })),
  createLocation: vi.fn(),
  updateLocation: vi.fn(),
}));

vi.mock('@/lib/api/inventoryClient', () => ({
  listStock: vi.fn(),
  listMovements: vi.fn(),
  recordMovement: vi.fn(),
}));
vi.mock('@/lib/api/pricingClient', () => ({
  listPromotions: vi.fn(),
  listCoupons: vi.fn(),
}));
vi.mock('@/lib/api/crmClient', () => ({
  listCustomers: vi.fn(),
  listCrmTags: vi.fn(),
}));
vi.mock('@/lib/api/campaignsClient', () => ({
  listCampaigns: vi.fn(),
  readDeliverability: vi.fn(),
}));
vi.mock('@/lib/api/mailTemplatesClient', () => ({
  listMailTemplates: vi.fn(),
}));
vi.mock('@/lib/api/retentionClient', () => ({
  previewRetention: vi.fn(),
  setLegalHold: vi.fn(),
  purgeRetention: vi.fn(),
}));
vi.mock('@/lib/api/operationsClient', () => ({
  readPaymentsHealth: vi.fn(),
  readModeHistory: vi.fn(),
  prepareModeChange: vi.fn(),
  confirmModeChange: vi.fn(),
}));
vi.mock('@/lib/api/shippingAdminClient', () => ({
  readShippingAdmin: vi.fn(),
  saveShippingConfig: vi.fn(),
  saveShippingRules: vi.fn(),
}));

const data = {
  list: vi.mocked(listAddresses),
  profile: vi.mocked(updateProfile),
};
const api = {
  listStaffUsers: vi.mocked(listStaffUsers),
  listStaffRoles: vi.mocked(listStaffRoles),
  inviteStaffUser: vi.mocked(inviteStaffUser),
  resendStaffInvite: vi.mocked(resendStaffInvite),
  updateStaffUser: vi.mocked(updateStaffUser),
  register: vi.mocked(register),
  login: vi.mocked(login),
  verify: vi.mocked(verify),
  enroll: vi.mocked(enroll),
  confirm: vi.mocked(confirm),
  forgetDevice: vi.mocked(forgetDevice),
  me: vi.mocked(me),
  logout: vi.mocked(logout),
  listOrders: vi.mocked(listOrders),
  readOrder: vi.mocked(readOrder),
  forgotPassword: vi.mocked(forgotPassword),
  resetPassword: vi.mocked(resetPassword),
  checkReset: vi.mocked(checkReset),
};

/** Meets every rule of FC 042 for Ana Flores. */
const STRONG = 'Ruta-Nevado7#Sur';

const { account, checkout } = getMessages('es-MX');
const CHALLENGE = 'c0000000-0000-4000-8000-000000000001';
const ORDER = 'YEK-2026-AB12CD34';

const BUYER = {
  id: 'b0000000-0000-4000-8000-000000000001',
  email: 'ana@example.test',
  fullName: 'Ana Flores',
  roles: ['customer'],
  permissions: ['account:self'],
};
const STAFF = {
  ...BUYER,
  fullName: 'Luis Staff',
  roles: ['staff_orders'],
  permissions: ['account:self', 'orders:read'],
};

const SUMMARY = {
  orderNumber: ORDER,
  status: 'PAID',
  method: 'CARD',
  itemsTotalMxnCents: 185000,
  shippingTotalMxnCents: 15000,
  totalMxnCents: 200000,
  createdAt: '2026-11-01T10:00:00.000Z',
  expiresAt: '2026-11-01T11:00:00.000Z',
  paidAt: '2026-11-01T10:20:00.000Z',
  isTest: true,
} as const;

const DETAIL: OrderDetail = {
  ...SUMMARY,
  status: 'PENDING_PAYMENT',
  paidAt: null,
  carrier: null,
  trackingNumber: null,
  trackingUrl: null,
  shippedAt: null,
  deliveredAt: null,
  lines: [
    {
      sku: 'PACK',
      nameEs: 'Paquete de campamento',
      nameEn: 'Camping pack',
      quantity: 1,
      unitPriceMxnCents: 185000,
      lineTotalMxnCents: 185000,
      allowsReturn: true,
      returnedQuantity: 0,
    },
  ],
  paymentEvents: [
    {
      processor: 'STRIPE',
      eventType: 'checkout.session.completed',
      processorStatus: 'paid',
      amountMxnCents: 200000,
      resultingStatus: 'PAID',
      isAlert: false,
      receivedAt: '2026-11-01T10:20:00.000Z',
    },
    {
      processor: 'MERCADO_PAGO',
      eventType: 'payment',
      processorStatus: null,
      amountMxnCents: null,
      resultingStatus: null,
      isAlert: true,
      receivedAt: '2026-11-01T12:00:00.000Z',
    },
  ],
};

const ok = <T,>(data: T) => ({ ok: true as const, data });
const no = (reason: string) => ({ ok: false as const, reason }) as never;

function renderApp() {
  return render(
    <AccountApp
      locale="es-MX"
      messages={account}
      methods={checkout.method.options}
    />
  );
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  // Every client is mocked or, for a console these suites do not drive, kept off the network:
  // the production API would answer 401 without a cookie and put the person out (FC 101).
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new TypeError('The network is off in these tests.');
    })
  );
  // FC 103 T1.1: the area puts the page itself; jsdom has no scrolling to do it with.
  vi.stubGlobal('scrollTo', vi.fn());
  globalThis.history.replaceState(null, '', '/cuenta/');
  api.me.mockResolvedValue(no('SESSION_INVALID_OR_EXPIRED'));
  api.listOrders.mockResolvedValue(
    ok({ items: [], nextCursor: null, hasMore: false, limit: 20 })
  );
  // FC 099: the badge of the panel asks the payments health of every account with orders:read.
  vi.mocked(readPaymentsHealth).mockResolvedValue(no('offline'));
  vi.mocked(readModeHistory).mockResolvedValue(no('offline'));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('account area · session mark (FC 053 T1.1, T2.1)', () => {
  it('prerenders the sign-in form inside a wrapper, with the grey skeleton beside it, so the stylesheet can swap them for whoever holds a session hint', () => {
    renderApp();
    const form = screen.getByRole('heading', { name: account.signIn.title });
    expect(form.closest('[data-visitor-prerender]')).not.toBeNull();
    const skeleton = document.querySelector('[data-session-skeleton]');
    expect(skeleton?.getAttribute('aria-busy')).toBe('true');
    expect(skeleton?.textContent).toContain(account.sessionLoading);
    expect(skeleton?.closest('[data-visitor-prerender]')).toBeNull();
  });

  it('leaves the stage of the form, and the skeleton with it, once the API confirms the session', async () => {
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    await screen.findByText(/Hola, Ana Flores/);
    expect(document.querySelector('[data-session-skeleton]')).toBeNull();
    expect(document.querySelector('[data-visitor-prerender]')).toBeNull();
  });
});

describe('account area · session cache (FC 053 F2)', () => {
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('paints the greeting of the tab in the skeleton while the API confirms, then keeps the confirmed account (T2.3)', async () => {
    localStorage.setItem('yekora_session_first_name_v1', 'Ana');
    sessionStorage.setItem(
      'yekora_session_cache_v1',
      JSON.stringify({
        userId: BUYER.id,
        firstName: 'Ana',
        roles: ['customer'],
        permissions: [],
      })
    );
    let answer!: (value: never) => void;
    api.me.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    renderApp();
    const skeleton = await waitFor(() => {
      const found = document.querySelector('[data-session-skeleton]');
      expect(found?.textContent).toContain('Hola, Ana');
      expect(found?.textContent).not.toContain('Flores');
      return found;
    });
    expect(skeleton).not.toBeNull();
    // The API is asked regardless of the cache.
    expect(api.me).toHaveBeenCalled();
    await act(async () => answer(ok(BUYER) as never));
    await screen.findByText(/Hola, Ana Flores/);
    const kept = sessionStorage.getItem('yekora_session_cache_v1') ?? '';
    expect(kept).toContain('Ana');
    expect(kept).not.toContain('Flores');
    expect(kept).not.toContain(BUYER.email);
  });

  it('ignores a cache without its hint, and erases it when the API says the session is gone (T2.4)', async () => {
    sessionStorage.setItem(
      'yekora_session_cache_v1',
      JSON.stringify({
        userId: BUYER.id,
        firstName: 'Ana',
        roles: [],
        permissions: [],
      })
    );
    api.me.mockResolvedValue(no('SESSION_INVALID_OR_EXPIRED'));
    renderApp();
    await waitFor(() => expect(api.me).toHaveBeenCalled());
    expect(
      document.querySelector('[data-session-skeleton]')?.textContent
    ).not.toContain('Hola, Ana');
    localStorage.setItem('yekora_session_first_name_v1', 'Ana');
    cleanup();
    renderApp();
    await waitFor(() =>
      expect(sessionStorage.getItem('yekora_session_cache_v1')).toBeNull()
    );
    expect(localStorage.getItem('yekora_session_first_name_v1')).toBeNull();
  });
});

describe('the simplified notice at sign-up (FC 081 F1, T2.3)', () => {
  it.each([
    [
      'es-MX',
      '/privacidad/',
      [
        'Ana Karen Flores Baca (YĒKORA), con domicilio en Av. Barones 209',
        'C.P. 98612, Guadalupe, Zacatecas',
        'trata tu nombre y correo',
        'finalidades primarias',
        'finalidad secundaria',
        'Mi cuenta › Privacidad',
        'contacto@yekora.mx',
      ],
    ],
    [
      'en',
      '/en/privacy/',
      [
        'Ana Karen Flores Baca (YĒKORA), located at Av. Barones 209',
        '98612 Guadalupe, Zacatecas',
        'processes your name and email',
        'primary purposes',
        'secondary purpose',
        'My account › Privacy',
        'contacto@yekora.mx',
      ],
    ],
  ] as const)(
    'says who is responsible, what for and how to limit it, with the whole notice one link away, before sending (%s)',
    (locale, href, said) => {
      const texts = getMessages(locale).account;
      render(
        <RegisterForm
          messages={texts}
          locale={locale}
          onRegistered={vi.fn()}
          onSignIn={vi.fn()}
        />
      );
      const link = screen.getByRole('link', {
        name: texts.register.privacyNotice.link,
      });
      expect(link.getAttribute('href')).toBe(href);
      // In a new tab, so what was typed stays.
      expect(link.getAttribute('target')).toBe('_blank');
      const notice = link.parentElement as HTMLElement;
      for (const phrase of said) expect(notice.textContent).toContain(phrase);
      const submit = screen.getByRole('button', {
        name: texts.register.submit,
      });
      expect(
        notice.compareDocumentPosition(submit) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    }
  );
});

describe('account area · signing in (FC 028 F2)', () => {
  it('lets a late "no session" answer leave someone who moved on alone (cold start)', async () => {
    let answer!: (value: never) => void;
    api.me.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    renderApp();
    press(account.signIn.toRegister);
    expect(
      screen.getByRole('heading', { name: account.register.title })
    ).toBeTruthy();
    await act(async () => answer(no('SESSION_INVALID_OR_EXPIRED')));
    expect(
      screen.getByRole('heading', { name: account.register.title })
    ).toBeTruthy();
  });

  it('signs a buyer in with the mailed code and shows their orders', async () => {
    renderApp();
    // The form is there at once, before the session check answers: no jump.
    expect(
      screen.getByRole('heading', { name: account.signIn.title })
    ).toBeTruthy();
    await waitFor(() => expect(api.me).toHaveBeenCalled());
    press(account.signIn.submit);
    expect(screen.getByRole('alert').textContent).toBe(account.errors.required);
    fireEvent.click(screen.getByRole('button', { name: account.dismiss }));
    expect(screen.queryByRole('alert')).toBeNull();
    api.login.mockResolvedValueOnce(no('INVALID_CREDENTIALS'));
    type(account.signIn.email, 'ana@example.test');
    type(account.signIn.password, 'wrong password');
    press(account.signIn.submit);
    // FC 100 F2: while the API answers, the notice names the account being checked.
    expect(
      screen.getByText(
        account.signIn.workingNotice.replace('{email}', 'ana@example.test')
      )
    ).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        account.errors.INVALID_CREDENTIALS
      )
    );
    api.login.mockResolvedValueOnce(
      ok({ challengeId: CHALLENGE, next: 'verify', channel: 'email' })
    );
    press(account.signIn.submit);
    await screen.findByRole('heading', { name: account.code.titleEmail });
    expect(screen.getByText(/ana@example\.test/)).toBeTruthy();
    press(account.code.submit);
    expect(screen.getByRole('alert').textContent).toBe(
      account.errors.codeFormat
    );
    fireEvent.click(screen.getByRole('button', { name: account.dismiss }));
    expect(screen.queryByRole('alert')).toBeNull();
    api.verify.mockResolvedValueOnce(no('INVALID_CODE'));
    type(account.code.label, '12a3456');
    press(account.code.submit);
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        account.errors.INVALID_CODE
      )
    );
    expect(api.verify).toHaveBeenLastCalledWith({
      challengeId: CHALLENGE,
      code: '123456',
    });
    api.verify.mockResolvedValueOnce(ok({ status: 'signed_in' }));
    api.me.mockResolvedValueOnce(ok(BUYER));
    press(account.code.submit);
    await screen.findByText('Hola, Ana Flores');
    await screen.findByText(account.orders.empty);
    expect(screen.queryByText(account.dashboard.panel)).toBeNull();
  });

  it('says why the session could not be read, other than being signed out', async () => {
    api.me.mockResolvedValueOnce(no('offline'));
    renderApp();
    expect(await screen.findByText(account.errors.offline)).toBeTruthy();
  });

  it('creates an account, then signs in with the e-mail filled in', async () => {
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    press(account.signIn.toRegister);
    const submit = () =>
      screen.getByRole('button', {
        name: account.register.submit,
      }) as HTMLButtonElement;
    // FC 042 T1.4: «Crear cuenta» stays off until the password meets every rule and both match.
    expect(submit().disabled).toBe(true);
    type(account.register.password, STRONG);
    type(account.register.confirm, STRONG);
    press(account.register.submit);
    expect(screen.getByRole('alert').textContent).toBe(account.errors.required);
    type(account.register.fullName, 'Ana Flores');
    type(account.register.email, ' ana@example.test ');
    type(account.register.password, 'short');
    expect(submit().disabled).toBe(true);
    type(account.register.password, STRONG);
    type(account.register.confirm, `${STRONG}x`);
    expect(submit().disabled).toBe(true);
    type(account.register.confirm, STRONG);
    expect(submit().disabled).toBe(false);
    // FC 055 T2.2: the form asks for identity only; the postal code lives in the book of addresses.
    expect(screen.queryByLabelText(/código postal/i)).toBeNull();
    expect(
      screen.getAllByRole('textbox').map((box) => box.getAttribute('name'))
    ).not.toContain('postalCode');
    expect(api.register).not.toHaveBeenCalled();
    api.register.mockResolvedValueOnce(no('PASSWORD_COMMON'));
    press(account.register.submit);
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        account.errors.PASSWORD_COMMON
      )
    );
    fireEvent.click(screen.getByRole('button', { name: account.dismiss }));
    expect(screen.queryByRole('alert')).toBeNull();
    api.register.mockResolvedValueOnce(ok({ status: 'accepted' }));
    press(account.register.submit);
    const accepted = account.register.accepted.replace(
      '{email}',
      'ana@example.test'
    );
    await screen.findByText(accepted);
    // The area's notice above the sign-in form waits until the person closes it.
    fireEvent.click(screen.getByRole('button', { name: account.dismiss }));
    expect(screen.queryByText(accepted)).toBeNull();
    // T2.7: the repetition never travels.
    expect(api.register).toHaveBeenLastCalledWith({
      email: 'ana@example.test',
      password: STRONG,
      fullName: 'Ana Flores',
      // FC 067: the language of the page the person registered from.
      preferredLocale: 'es-MX',
    });
    expect(
      (screen.getByLabelText(account.signIn.email) as HTMLInputElement).value
    ).toBe('ana@example.test');
    press(account.signIn.toRegister);
    press(account.register.toSignIn);
    await screen.findByRole('heading', { name: account.signIn.title });
  });

  it('FC 067 T2.3 · offers the language of the mail with the page language chosen, and sends the one picked', async () => {
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    press(account.signIn.toRegister);
    const select = (await screen.findByLabelText(
      account.language.label
    )) as HTMLSelectElement;
    expect(select.value).toBe('es-MX');
    expect(
      [...select.options].map((option) => [option.value, option.textContent])
    ).toEqual([
      ['es-MX', account.language.options['es-MX']],
      ['en', account.language.options.en],
    ]);
    // A guided field: its hint and its example are tied to the control.
    expect(select.getAttribute('aria-describedby')).toBeTruthy();
    fireEvent.change(select, { target: { value: 'en' } });
    type(account.register.fullName, 'Ana Flores');
    type(account.register.email, 'ana@example.test');
    type(account.register.password, STRONG);
    type(account.register.confirm, STRONG);
    api.register.mockResolvedValueOnce(ok({ status: 'accepted' }));
    press(account.register.submit);
    await screen.findByText(
      account.register.accepted.replace('{email}', 'ana@example.test')
    );
    expect(api.register).toHaveBeenLastCalledWith({
      email: 'ana@example.test',
      password: STRONG,
      fullName: 'Ana Flores',
      preferredLocale: 'en',
    });
  });

  it('makes staff turn the authenticator on, shows the backup codes once and signs in', async () => {
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    api.login.mockResolvedValueOnce(
      ok({ challengeId: CHALLENGE, next: 'verify', channel: 'email' })
    );
    type(account.signIn.email, 'luis@example.test');
    type(account.signIn.password, 'correct horse battery');
    press(account.signIn.submit);
    await screen.findByRole('heading', { name: account.code.titleEmail });
    api.verify.mockResolvedValueOnce(no('TOTP_NOT_ENROLLED'));
    let secret!: (value: unknown) => void;
    api.enroll.mockReturnValueOnce(
      new Promise((resolve) => {
        secret = resolve;
      }) as never
    );
    type(account.code.label, '123456');
    press(account.code.submit);
    await screen.findByText(account.enroll.loading);
    await act(async () =>
      secret(
        ok({
          secret: 'JBSWY3DPEHPK3PXP',
          otpauthUri: 'otpauth://totp/Y:luis?secret=JBSWY3DPEHPK3PXP',
        })
      )
    );
    const qr = screen.getByAltText(account.enroll.qrAlt) as HTMLImageElement;
    expect(qr.src).toMatch(/^data:image\/gif;base64,/);
    expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: account.enroll.openApp })
        .getAttribute('href')
    ).toContain('otpauth://totp/');
    type(account.enroll.label, '12345678');
    press(account.enroll.submit);
    expect(screen.getByRole('alert').textContent).toBe(
      account.errors.codeFormat
    );
    fireEvent.click(screen.getByRole('button', { name: account.dismiss }));
    expect(screen.queryByRole('alert')).toBeNull();
    api.confirm.mockResolvedValueOnce(no('INVALID_CODE'));
    type(account.enroll.label, '654321');
    press(account.enroll.submit);
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        account.errors.INVALID_CODE
      )
    );
    const codes = Array.from({ length: 8 }, (_, i) => `1234567${i}`);
    api.confirm.mockResolvedValueOnce(ok({ backupCodes: codes }));
    press(account.enroll.submit);
    const list = await screen.findByRole('list', {
      name: account.backup.listLabel,
    });
    expect(list.textContent).toContain('12345670');
    api.me.mockResolvedValueOnce(ok(STAFF));
    press(account.backup.continue);
    await screen.findByText('Hola, Luis Staff');
  });

  it('says why the authenticator secret could not be issued, and lets the person start over', async () => {
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    api.login.mockResolvedValueOnce(
      ok({ challengeId: CHALLENGE, next: 'verify', channel: 'authenticator' })
    );
    type(account.signIn.email, 'luis@example.test');
    type(account.signIn.password, 'correct horse battery');
    press(account.signIn.submit);
    await screen.findByRole('heading', {
      name: account.code.titleAuthenticator,
    });
    expect(screen.getByText(account.code.hintAuthenticator)).toBeTruthy();
    api.verify.mockResolvedValueOnce(no('TOTP_NOT_ENROLLED'));
    api.enroll.mockResolvedValueOnce(no('INVALID_CHALLENGE'));
    type(account.code.label, '123456');
    press(account.code.submit);
    await screen.findByText(account.errors.INVALID_CHALLENGE);
    press(account.code.restart);
    await screen.findByRole('heading', { name: account.signIn.title });
  });

  it('starts over from the code step', async () => {
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    api.login.mockResolvedValueOnce(
      ok({ challengeId: CHALLENGE, next: 'verify', channel: 'email' })
    );
    type(account.signIn.email, 'ana@example.test');
    type(account.signIn.password, 'p');
    press(account.signIn.submit);
    await screen.findByRole('heading', { name: account.code.titleEmail });
    press(account.code.restart);
    expect(
      await screen.findByRole('heading', { name: account.signIn.title })
    ).toBeTruthy();
  });

  it('ignores a secret that arrives after the person left the step', async () => {
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    api.login.mockResolvedValueOnce(
      ok({ challengeId: CHALLENGE, next: 'verify', channel: 'email' })
    );
    type(account.signIn.email, 'luis@example.test');
    type(account.signIn.password, 'p');
    press(account.signIn.submit);
    await screen.findByRole('heading', { name: account.code.titleEmail });
    api.verify.mockResolvedValueOnce(no('TOTP_NOT_ENROLLED'));
    let secret!: (value: unknown) => void;
    api.enroll.mockReturnValueOnce(
      new Promise((resolve) => {
        secret = resolve;
      }) as never
    );
    type(account.code.label, '123456');
    press(account.code.submit);
    await screen.findByText(account.enroll.loading);
    press(account.code.restart);
    await act(async () =>
      secret(ok({ secret: 'A', otpauthUri: 'otpauth://totp/x' }))
    );
    expect(screen.queryByAltText(account.enroll.qrAlt)).toBeNull();
  });
});

describe('account area · trusted device (FC 028 Enmienda 1, E2)', () => {
  it('tells the buyer to look in Spam if the code is late (T2.6f), and remembers the device when asked', async () => {
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    api.login.mockResolvedValueOnce(
      ok({ challengeId: CHALLENGE, next: 'verify', channel: 'email' })
    );
    type(account.signIn.email, 'ana@example.test');
    type(account.signIn.password, 'p');
    press(account.signIn.submit);
    await screen.findByRole('heading', { name: account.code.titleEmail });
    expect(screen.getByText(/Spam/).textContent).toContain('ana@example.test');
    expect(screen.getByText(account.code.rememberHint)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(account.code.remember));
    api.verify.mockResolvedValueOnce(ok({ status: 'signed_in' }));
    api.me.mockResolvedValueOnce(ok(BUYER));
    type(account.code.label, '123456');
    press(account.code.submit);
    await screen.findByText('Hola, Ana Flores');
    expect(api.verify).toHaveBeenLastCalledWith({
      challengeId: CHALLENGE,
      code: '123456',
      rememberDevice: true,
    });
  });

  it('never offers to remember the device when the code comes from the authenticator', async () => {
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    api.login.mockResolvedValueOnce(
      ok({ challengeId: CHALLENGE, next: 'verify', channel: 'authenticator' })
    );
    type(account.signIn.email, 'luis@example.test');
    type(account.signIn.password, 'p');
    press(account.signIn.submit);
    await screen.findByRole('heading', {
      name: account.code.titleAuthenticator,
    });
    expect(screen.queryByLabelText(account.code.remember)).toBeNull();
  });

  it('signs straight in on a remembered device (201)', async () => {
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    api.login.mockResolvedValueOnce(ok({ status: 'signed_in' }) as never);
    api.me.mockResolvedValueOnce(ok(BUYER));
    type(account.signIn.email, 'ana@example.test');
    type(account.signIn.password, 'p');
    press(account.signIn.submit);
    await screen.findByText('Hola, Ana Flores');
    expect(api.verify).not.toHaveBeenCalled();
  });
});

describe('account area · the header switches the visitor between forms (FC 056)', () => {
  type Form = 'signIn' | 'register' | 'forgot' | 'code' | 'enroll' | 'reset';

  /** What the header does inside the area (FC 103 T1.1): the same move as AccountMenu's. */
  const headerGo = (url: string) => {
    act(() => {
      navigateAccount(url);
    });
  };

  /** The heading each form shows. */
  const HEADING: Record<Form | 'backup', string> = {
    signIn: account.signIn.title,
    register: account.register.title,
    forgot: account.forgot.title,
    code: account.code.titleEmail,
    enroll: account.enroll.title,
    reset: account.reset.title,
    backup: account.backup.title,
  };

  /** Walks a visitor to a form, the way they would get there. */
  async function reach(form: Form | 'backup') {
    if (form === 'reset') {
      globalThis.history.replaceState(
        null,
        '',
        `/cuenta/?action=reset-password&token=${'a'.repeat(64)}`
      );
      api.checkReset.mockResolvedValueOnce(
        ok({ email: BUYER.email, fullName: BUYER.fullName })
      );
    }
    renderApp();
    await screen.findByRole('heading', {
      name: form === 'reset' ? account.reset.title : account.signIn.title,
    });
    if (form === 'register') press(account.signIn.toRegister);
    if (form === 'forgot') press(account.signIn.forgot);
    if (form === 'code' || form === 'enroll' || form === 'backup') {
      api.login.mockResolvedValueOnce(
        ok({ challengeId: CHALLENGE, next: 'verify', channel: 'email' })
      );
      type(account.signIn.email, 'luis@example.test');
      type(account.signIn.password, 'correct horse battery');
      press(account.signIn.submit);
      await screen.findByRole('heading', { name: account.code.titleEmail });
    }
    if (form === 'enroll' || form === 'backup') {
      api.verify.mockResolvedValueOnce(no('TOTP_NOT_ENROLLED'));
      api.enroll.mockResolvedValueOnce(
        ok({
          secret: 'JBSWY3DPEHPK3PXP',
          otpauthUri: 'otpauth://totp/Y:luis?secret=JBSWY3DPEHPK3PXP',
        })
      );
      type(account.code.label, '123456');
      press(account.code.submit);
      await screen.findByAltText(account.enroll.qrAlt);
    }
    if (form === 'backup') {
      api.confirm.mockResolvedValueOnce(
        ok({ backupCodes: Array.from({ length: 8 }, (_, i) => `1234567${i}`) })
      );
      type(account.enroll.label, '654321');
      press(account.enroll.submit);
    }
    await screen.findByRole('heading', { name: HEADING[form] });
  }

  it.each(['register', 'forgot', 'code', 'enroll', 'reset'] as const)(
    '«Entrar» of the header takes a visitor from the %s form to the sign-in form, empty (T2.1)',
    async (form) => {
      await reach(form);
      headerGo('/cuenta/');
      await screen.findByRole('heading', { name: account.signIn.title });
      expect(
        (screen.getByLabelText(account.signIn.email) as HTMLInputElement).value
      ).toBe('');
      expect(screen.queryByRole('heading', { name: HEADING[form] })).toBeNull();
    }
  );

  it.each(['signIn', 'forgot', 'code', 'enroll', 'reset'] as const)(
    '«Crear cuenta» of the header takes a visitor from the %s form to the sign-up form and cleans the address (T2.2)',
    async (form) => {
      await reach(form);
      headerGo('/cuenta/?action=register');
      await screen.findByRole('heading', { name: account.register.title });
      expect(globalThis.location.search).toBe('');
    }
  );

  it('leaves the form alone when the header asks for the one the visitor is already in', async () => {
    await reach('register');
    type(account.register.fullName, 'Ana Flores');
    headerGo('/cuenta/?action=register');
    expect(
      (screen.getByLabelText(account.register.fullName) as HTMLInputElement)
        .value
    ).toBe('Ana Flores');
    cleanup();
    await reach('signIn');
    type(account.signIn.email, 'ana@example.test');
    headerGo('/cuenta/');
    expect(
      (screen.getByLabelText(account.signIn.email) as HTMLInputElement).value
    ).toBe('ana@example.test');
  });

  it.each(['/cuenta/', '/cuenta/?action=register'])(
    'never takes the backup codes away with the header (%s): they are shown once (T2.3)',
    async (url) => {
      await reach('backup');
      const codes = screen.getByRole('list', {
        name: account.backup.listLabel,
      });
      headerGo(url);
      expect(
        screen.getByRole('heading', { name: account.backup.title })
      ).toBeTruthy();
      expect(screen.getByRole('list', { name: account.backup.listLabel })).toBe(
        codes
      );
      expect(codes.textContent).toContain('12345670');
      expect(globalThis.location.search).toBe('');
    }
  );

  it('does not move a visitor who goes to a section address: only the two intentions of the header count', async () => {
    await reach('register');
    headerGo('/cuenta/datos/');
    expect(
      screen.getByRole('heading', { name: account.register.title })
    ).toBeTruthy();
  });

  it('leaves a signed-in person where they are when the address changes (T2.4)', async () => {
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    await screen.findByText('Hola, Ana Flores');
    headerGo('/cuenta/?action=register');
    headerGo('/cuenta/');
    expect(screen.getByText('Hola, Ana Flores')).toBeTruthy();
    expect(
      screen.queryByRole('heading', { name: account.register.title })
    ).toBeNull();
  });
});

describe('account area · data and addresses (FC 051 T1.4, T2.6)', () => {
  it('opens «Datos y domicilios» by its address, and asks who is signed in again after saving the profile', async () => {
    api.me.mockResolvedValue(ok(BUYER));
    data.list.mockResolvedValue(ok({ items: [], max: 5 }));
    data.profile.mockResolvedValue(ok({ fullName: 'Ana P. Flores' }));
    globalThis.history.replaceState(null, '', '/cuenta/datos/');
    renderApp();
    const form = await screen.findByRole('form', {
      name: account.data.profile.title,
    });
    const breadcrumb = screen.getByRole('navigation', {
      name: account.dashboard.breadcrumb,
    });
    expect(
      within(breadcrumb).getByText(account.dashboard.profile)
    ).toBeTruthy();
    api.me.mockResolvedValue(ok({ ...BUYER, fullName: 'Ana P. Flores' }));
    fireEvent.change(within(form).getByLabelText(account.data.profile.phone), {
      target: { value: '4929421780' },
    });
    fireEvent.submit(form);
    expect(
      await screen.findByText(
        account.data.profile.saved.replace('{name}', BUYER.fullName)
      )
    ).toBeTruthy();
    await screen.findByText('Hola, Ana P. Flores');
  });
});

describe('account area · saved cards (FC 054 F1, T2.4, T2.6)', () => {
  it('opens «Métodos de pago» by its address, under the breadcrumb, for any signed-in account', async () => {
    api.me.mockResolvedValue(ok(BUYER));
    vi.mocked(listPaymentMethods).mockResolvedValue(
      ok({
        items: [
          {
            id: 'pm_1Visa000000001',
            brand: 'visa',
            last4: '4242',
            expMonth: 3,
            expYear: 2031,
          },
        ],
        hasCustomer: true,
      })
    );
    globalThis.history.replaceState(null, '', '/cuenta/metodos-pago/');
    renderApp();
    expect(
      await screen.findByRole('heading', { name: 'Visa terminada en 4242' })
    ).toBeTruthy();
    const breadcrumb = screen.getByRole('navigation', {
      name: account.dashboard.breadcrumb,
    });
    expect(
      within(breadcrumb).getByText(account.dashboard['payment-methods'])
    ).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Mercado Pago' })).toBeTruthy();
  });
});

describe('account area · the discount of an order (FC 141 T1.1, T1.2)', () => {
  const COUPON = {
    ...DETAIL,
    itemsTotalMxnCents: 51900,
    shippingTotalMxnCents: 15000,
    totalMxnCents: 66900,
  };
  const valueOf = (term: string) =>
    screen.getByText(term, { selector: 'dt' }).nextElementSibling?.textContent;
  const open = async (order: OrderDetail) => {
    globalThis.history.replaceState(null, '', `/cuenta/${ORDER}/`);
    api.me.mockResolvedValue(ok(BUYER));
    api.readOrder.mockResolvedValue(ok(order));
    renderApp();
    await screen.findByText(account.orders.itemsTotal, { selector: 'dt' });
  };

  it.each([
    ['PRUE10', 'Descuento (PRUE10)'],
    [null, 'Descuento'],
    ['', 'Descuento'],
  ])(
    'adds up for the buyer with the coupon %j: products, discount and total',
    async (couponCode, label) => {
      await open({ ...COUPON, discountMxnCents: 100, couponCode });
      expect(valueOf(account.orders.itemsTotal)).toBe('$520.00 MXN');
      expect(valueOf(label)).toBe('−$1.00 MXN');
      expect(valueOf(account.orders.total)).toBe('$669.00 MXN');
    }
  );

  it.each([
    ['no discount', { discountMxnCents: 0, couponCode: null }],
    ['the answer of an older API', {}],
  ])('shows no discount row with %s', async (_case, fields) => {
    await open({ ...COUPON, ...fields });
    expect(valueOf(account.orders.itemsTotal)).toBe('$519.00 MXN');
    expect(screen.queryByText(/^Descuento/)).toBeNull();
  });
});

describe('account area · tracking and fulfillment of an order (FC 068 F1, T2.3)', () => {
  const SHIPPED_DETAIL = {
    ...DETAIL,
    status: 'PAID',
    fulfillment: 'SHIPPED',
    paidAt: SUMMARY.paidAt,
    paymentEvents: [],
    carrier: 'DHL',
    trackingNumber: '1234567890',
    trackingUrl: 'https://www.dhl.com/track?id=1234567890',
    shippedAt: '2026-11-02T09:00:00.000Z',
    deliveredAt: null,
  } as OrderDetail;
  const MANAGER = {
    ...STAFF,
    fullName: 'Luis Operador',
    permissions: ['account:self', 'orders:read', 'orders:manage'],
  };

  it('shows the buyer the step, the carrier, the tracking number and a link that leaves the site safely', async () => {
    globalThis.history.replaceState(null, '', `/cuenta/${ORDER}/`);
    api.me.mockResolvedValue(ok(BUYER));
    api.readOrder.mockResolvedValue(ok(SHIPPED_DETAIL));
    renderApp();
    await screen.findByText(account.orders.carrier);
    expect(screen.getByText(account.statuses.SHIPPED)).toBeTruthy();
    expect(screen.getByText('DHL')).toBeTruthy();
    expect(screen.getByText('1234567890')).toBeTruthy();
    expect(screen.getByText(account.orders.shippedAt)).toBeTruthy();
    const link = screen.getByRole('link', { name: account.orders.trackLink });
    expect(link.getAttribute('href')).toBe(
      'https://www.dhl.com/track?id=1234567890'
    );
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    // The buyer gets no controls: only the panel operates the order.
    expect(
      screen.queryByRole('region', { name: account.fulfillment.title })
    ).toBeNull();
  });

  it('shows a delivered order its delivery time, and no parcel rows before it ships', async () => {
    globalThis.history.replaceState(null, '', `/cuenta/${ORDER}/`);
    api.me.mockResolvedValue(ok(BUYER));
    api.readOrder.mockResolvedValue(
      ok({
        ...SHIPPED_DETAIL,
        fulfillment: 'DELIVERED',
        trackingUrl: null,
        deliveredAt: '2026-11-04T16:00:00.000Z',
      })
    );
    renderApp();
    await screen.findByText(account.orders.deliveredAt);
    expect(
      screen.queryByRole('link', { name: account.orders.trackLink })
    ).toBeNull();
    cleanup();
    api.readOrder.mockResolvedValue(ok(DETAIL));
    renderApp();
    await screen.findByText(account.orders.status);
    expect(screen.queryByText(account.orders.carrier)).toBeNull();
    expect(screen.queryByText(account.orders.tracking)).toBeNull();
  });

  it('gives the panel of an account with orders:manage the fulfillment, and re-reads the order after a step', async () => {
    globalThis.history.replaceState(null, '', `/cuenta/panel/${ORDER}/`);
    api.me.mockResolvedValue(ok(MANAGER));
    api.readOrder
      .mockResolvedValueOnce(
        ok({
          ...SHIPPED_DETAIL,
          fulfillment: null,
          carrier: null,
          trackingNumber: null,
          trackingUrl: null,
          shippedAt: null,
        })
      )
      .mockResolvedValue(ok({ ...SHIPPED_DETAIL, fulfillment: 'PREPARING' }));
    vi.mocked(prepareOrder).mockResolvedValue({
      ok: true,
      data: {
        orderNumber: ORDER,
        fulfillment: 'PREPARING',
        carrier: null,
        trackingNumber: null,
        trackingUrl: null,
        shippedAt: null,
        deliveredAt: null,
      },
    });
    renderApp();
    const prepare = await screen.findByRole('button', {
      name: account.fulfillment.prepare,
    });
    fireEvent.click(prepare);
    await waitFor(() => expect(api.readOrder).toHaveBeenCalledTimes(2));
    expect(vi.mocked(prepareOrder)).toHaveBeenCalledWith(ORDER);
    expect(shipOrder).not.toHaveBeenCalled();
    expect(deliverOrder).not.toHaveBeenCalled();
    await screen.findByText(account.statuses.PREPARING, { selector: 'dd' });
  });

  it('keeps the fulfillment out of the panel of staff who only read orders', async () => {
    globalThis.history.replaceState(null, '', `/cuenta/panel/${ORDER}/`);
    api.me.mockResolvedValue(ok(STAFF));
    api.readOrder.mockResolvedValue(ok(SHIPPED_DETAIL));
    renderApp();
    await screen.findByText(account.orders.carrier);
    expect(
      screen.queryByRole('region', { name: account.fulfillment.title })
    ).toBeNull();
  });

  it('offers the receipt again only on a counter sale, to whoever sells at the counter (FC 145 T2.3)', async () => {
    const seller = {
      ...STAFF,
      permissions: [...STAFF.permissions, 'pos:sell'],
    };
    const sale = { ...DETAIL, channel: 'pos' as const };
    const again = { name: account.pos.showReceipt };
    for (const [who, order, shown] of [
      [seller, sale, true],
      [STAFF, sale, false],
      [seller, { ...DETAIL, channel: 'online' as const }, false],
    ] as const) {
      globalThis.history.replaceState(null, '', `/cuenta/panel/${ORDER}/`);
      api.me.mockResolvedValue(ok(who));
      api.readOrder.mockResolvedValue(ok(order));
      renderApp();
      await screen.findByText('Clave: PACK');
      expect(screen.queryByRole('button', again) !== null).toBe(shown);
      cleanup();
    }
  });

  it('lets the buyer cancel an order waiting for its payment, and re-reads it (FC 086 F2)', async () => {
    globalThis.history.replaceState(null, '', `/cuenta/${ORDER}/`);
    api.me.mockResolvedValue(ok(BUYER));
    api.readOrder
      .mockResolvedValueOnce(ok(DETAIL))
      .mockResolvedValue(ok({ ...DETAIL, status: 'CANCELLED' }));
    vi.mocked(cancelAccountOrder).mockResolvedValue(
      ok({ orderNumber: ORDER, status: 'CANCELLED', fulfillment: null })
    );
    renderApp();
    const cancel = account.orders.cancel;
    fireEvent.click(await screen.findByRole('button', { name: cancel.button }));
    fireEvent.click(screen.getByRole('button', { name: cancel.confirm }));
    await waitFor(() => expect(api.readOrder).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByText(fill(cancel.done, { number: ORDER }))
    ).toBeTruthy();
  });

  it('gives a manager with returns:prepare the resolution of a review, and re-reads the order (FC 086 F2)', async () => {
    globalThis.history.replaceState(null, '', `/cuenta/panel/${ORDER}/`);
    api.me.mockResolvedValue(
      ok({
        ...MANAGER,
        permissions: [...MANAGER.permissions, 'returns:prepare'],
      })
    );
    const review = { ...DETAIL, status: 'NEEDS_REVIEW' as const };
    api.readOrder.mockResolvedValue(ok(review));
    vi.mocked(resolveOrderReview).mockResolvedValue(
      ok({
        orderNumber: ORDER,
        status: 'NEEDS_REVIEW',
        returnId: 3,
        refundMxnCents: 1000,
      })
    );
    renderApp();
    const texts = account.fulfillment.review;
    fireEvent.change(await screen.findByLabelText(texts.noteLabel), {
      target: { value: 'Pidió su dinero' },
    });
    fireEvent.click(screen.getByRole('button', { name: texts.prepareRefund }));
    await waitFor(() => expect(api.readOrder).toHaveBeenCalledTimes(2));
    expect(
      screen.queryByRole('button', { name: account.orders.cancel.button })
    ).toBeNull();
  });
});

describe('account area · orders (FC 028 F2, T2.6)', () => {
  it('lets staff switch to the panel, filter, page, open an order and come back', async () => {
    api.me.mockResolvedValue(ok(STAFF));
    api.listOrders.mockResolvedValue(
      ok({ items: [SUMMARY], nextCursor: 'second', hasMore: true, limit: 20 })
    );
    api.readOrder.mockResolvedValue(ok(DETAIL));
    renderApp();
    await screen.findByText('Hola, Luis Staff');
    // The account menu of the header (FC 047) pushes the address and tells the area.
    globalThis.history.pushState(null, '', '/cuenta/panel/');
    act(() => {
      globalThis.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByLabelText(account.orders.filter);
    fireEvent.change(screen.getByLabelText(account.orders.filter), {
      target: { value: 'PAID' },
    });
    await waitFor(() =>
      expect(api.listOrders).toHaveBeenLastCalledWith('admin', {
        cursor: undefined,
        status: 'PAID',
        q: '',
        lang: 'es-MX',
      })
    );
    await screen.findByText('Página 1');
    press(account.cursorPager.next);
    await screen.findByText('Página 2');
    expect(api.listOrders).toHaveBeenLastCalledWith('admin', {
      cursor: 'second',
      status: 'PAID',
      q: '',
      lang: 'es-MX',
    });
    press(account.cursorPager.previous);
    await screen.findByText('Página 1');
    expect(screen.getByText(account.orders.test)).toBeTruthy();
    fireEvent.click(
      screen.getByRole('link', { name: `Ver detalle del pedido ${ORDER}` })
    );
    expect(globalThis.location.pathname).toBe(`/cuenta/panel/${ORDER}/`);
    await screen.findByText(account.orders.alert);
    expect(api.readOrder).toHaveBeenCalledWith('admin', ORDER);
    expect(screen.getByText(account.orders.expiresAt)).toBeTruthy();
    expect(screen.getByText('Clave: PACK')).toBeTruthy();
    expect(screen.getByText(/Sin cambio/)).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: account.orders.back }));
    expect(globalThis.location.pathname).toBe('/cuenta/panel/');
    fireEvent.click(screen.getByRole('link', { name: account.title }));
    expect(globalThis.location.pathname).toBe('/cuenta/');
  });

  it('opens the order a link names, and follows the back button', async () => {
    globalThis.history.replaceState(null, '', `/cuenta/${ORDER}/`);
    api.me.mockResolvedValue(ok(BUYER));
    api.readOrder.mockResolvedValue(
      ok({ ...DETAIL, paidAt: SUMMARY.paidAt, paymentEvents: [] })
    );
    renderApp();
    await screen.findByText(account.orders.noPayments);
    expect(api.readOrder).toHaveBeenCalledWith('account', ORDER);
    expect(screen.getByText(account.orders.paidAt)).toBeTruthy();
    act(() => {
      globalThis.history.replaceState(null, '', '/cuenta/');
      globalThis.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByText(account.orders.empty);
  });

  it('names each product bought beside its SKU, in the page language (FC 111 A4)', async () => {
    globalThis.history.replaceState(null, '', `/cuenta/${ORDER}/`);
    api.me.mockResolvedValue(ok(BUYER));
    api.readOrder.mockResolvedValue(ok(DETAIL));
    const view = renderApp();
    await screen.findByText('Paquete de campamento');
    expect(screen.getByText('Clave: PACK').className).toContain('font-mono');
    expect(
      screen.getByRole('columnheader', { name: account.orders.product })
    ).toBeTruthy();
    view.unmount();
    const en = getMessages('en');
    globalThis.history.replaceState(null, '', `/en/account/${ORDER}/`);
    render(
      <AccountApp
        locale="en"
        messages={en.account}
        methods={en.checkout.method.options}
      />
    );
    await screen.findByText('Camping pack');
  });

  it('falls back to the SKU when an older answer carries no product name (Q03)', async () => {
    globalThis.history.replaceState(null, '', `/cuenta/${ORDER}/`);
    api.me.mockResolvedValue(ok(BUYER));
    const [line] = DETAIL.lines;
    const bare = {
      sku: line.sku,
      quantity: line.quantity,
      unitPriceMxnCents: line.unitPriceMxnCents,
      lineTotalMxnCents: line.lineTotalMxnCents,
      allowsReturn: line.allowsReturn,
      returnedQuantity: line.returnedQuantity,
    };
    api.readOrder.mockResolvedValue(ok({ ...DETAIL, lines: [bare] }));
    renderApp();
    await screen.findByText(account.orders.alert);
    expect(screen.getByText('PACK')).toBeTruthy();
    expect(screen.getByText('Clave: PACK')).toBeTruthy();
  });

  it('shows a neutral not-found for an order that does not exist or is not theirs, with no hint of which (FC 062 T2.1)', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/YEK-2026-AB12CD99/');
    api.me.mockResolvedValue(ok(BUYER));
    api.readOrder.mockResolvedValue(no('not_found'));
    renderApp();
    await screen.findByText(account.errors.not_found);
    expect(screen.queryByText(account.orders.paidAt)).toBeNull();
  });

  it('holds the orders and the returns in two tabs, and an order opened from a return comes back to it (FC 134)', async () => {
    api.me.mockResolvedValue(ok(BUYER));
    api.readOrder.mockResolvedValue(ok(DETAIL));
    vi.mocked(listBuyerReturns).mockResolvedValue(
      ok({
        items: [
          {
            id: 1,
            orderNumber: ORDER,
            status: 'REQUESTED' as const,
            reason: 'DEFECT' as const,
            comment: null,
            items: [{ sku: 'PACK', quantity: 1 }],
            refundMxnCents: null,
            createdAt: '2026-12-01T18:00:00.000Z',
            confirmedAt: null,
          },
        ],
        nextCursor: null,
        hasMore: false,
        limit: 20,
      })
    );
    renderApp();
    expect(
      await screen.findByRole('heading', { name: 'Pedidos y devoluciones' })
    ).toBeTruthy();
    const tab = (name: string) => screen.getByRole('tab', { name });
    expect(tab('Pedidos').getAttribute('aria-selected')).toBe('true');
    expect(listBuyerReturns).not.toHaveBeenCalled();
    fireEvent.click(tab('Devoluciones'));
    fireEvent.click(await screen.findByRole('link', { name: /AB12CD34/ }));
    expect(globalThis.location.pathname).toBe(`/cuenta/${ORDER}/`);
    fireEvent.click(await screen.findByText(account.orders.back));
    expect(tab('Devoluciones').getAttribute('aria-selected')).toBe('true');
  });

  it('keeps a buyer out of the panel even when the path names it', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/panel/');
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    await screen.findByText(account.orders.empty);
    expect(api.listOrders).toHaveBeenCalledWith('account', {
      cursor: undefined,
      status: '',
      q: '',
      lang: 'es-MX',
    });
  });

  it('FC 105 F2 · searches the panel on the server once the typing pauses, from page 1, and says when the search was partial', async () => {
    api.me.mockResolvedValue(ok(STAFF));
    api.listOrders.mockResolvedValue(
      ok({ items: [SUMMARY], nextCursor: 'second', hasMore: true, limit: 20 })
    );
    renderApp();
    await screen.findByText('Hola, Luis Staff');
    globalThis.history.pushState(null, '', '/cuenta/panel/');
    act(() => {
      globalThis.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByText('Página 1');
    press(account.cursorPager.next);
    await screen.findByText('Página 2');
    api.listOrders.mockResolvedValue(
      ok({
        items: [SUMMARY],
        nextCursor: 'more',
        hasMore: true,
        limit: 20,
        truncated: true,
      })
    );
    const box = screen.getByRole('searchbox', {
      name: account.orders.search.label,
    });
    expect(box.getAttribute('placeholder')).toBe(
      account.orders.search.placeholderPanel
    );
    fireEvent.change(box, { target: { value: ' ana flo' } });
    fireEvent.change(box, { target: { value: ' ana flores ' } });
    await waitFor(() =>
      expect(api.listOrders).toHaveBeenLastCalledWith('admin', {
        cursor: undefined,
        status: '',
        q: 'ana flores',
        lang: 'es-MX',
      })
    );
    expect(
      api.listOrders.mock.calls.filter(([, query]) => query.q === 'ana flo')
    ).toEqual([]);
    expect(await screen.findByText(account.cursorPager.partial)).toBeTruthy();
    // The same box stays on screen while the page loads: what was typed and its focus stay.
    expect(
      screen.getByRole('searchbox', { name: account.orders.search.label })
    ).toBe(box);
    press(account.cursorPager.keepSearching);
    await waitFor(() =>
      expect(api.listOrders).toHaveBeenLastCalledWith('admin', {
        cursor: 'more',
        status: '',
        q: 'ana flores',
        lang: 'es-MX',
      })
    );
  });

  it('says why a list or an order could not be read', async () => {
    api.me.mockResolvedValue(ok(STAFF));
    api.listOrders.mockResolvedValueOnce(no('PERMISSION_DENIED'));
    renderApp();
    await screen.findByText(account.errors.PERMISSION_DENIED);
    cleanup();
    globalThis.history.replaceState(null, '', `/cuenta/${ORDER}/`);
    api.readOrder.mockResolvedValueOnce(no('DATA_DOMAIN_FORBIDDEN'));
    renderApp();
    expect(
      // FC 062 T2.1: someone else's order reads like a missing one.
      await screen.findByText(account.errors.not_found)
    ).toBeTruthy();
  });

  it('shows the empty panel, and ignores answers that arrive after leaving', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/panel/');
    api.me.mockResolvedValue(ok(STAFF));
    renderApp();
    await screen.findByText(account.orders.emptyPanel);
    let late!: (value: unknown) => void;
    api.readOrder.mockReturnValueOnce(
      new Promise((resolve) => {
        late = resolve;
      }) as never
    );
    let lateList!: (value: unknown) => void;
    api.listOrders.mockReturnValueOnce(
      new Promise((resolve) => {
        lateList = resolve;
      }) as never
    );
    act(() => {
      globalThis.history.replaceState(null, '', `/cuenta/panel/${ORDER}/`);
      globalThis.dispatchEvent(new PopStateEvent('popstate'));
    });
    act(() => {
      globalThis.history.replaceState(null, '', '/cuenta/panel/');
      globalThis.dispatchEvent(new PopStateEvent('popstate'));
    });
    cleanup();
    await act(async () => {
      late(ok(DETAIL));
      lateList(ok({ items: [], page: 1, pageSize: 20, total: 0 }));
    });
    expect(screen.queryByText(account.orders.alert)).toBeNull();
  });

  it('says where you are with a breadcrumb whose first step returns to the orders (FC 047 T2.5)', async () => {
    globalThis.history.replaceState(null, '', `/cuenta/${ORDER}/`);
    api.me.mockResolvedValue(ok(BUYER));
    api.readOrder.mockResolvedValue(ok(DETAIL));
    renderApp();
    await screen.findByText('Hola, Ana Flores');
    const crumbs = screen.getByRole('navigation', {
      name: account.dashboard.breadcrumb,
    });
    expect(
      within(crumbs)
        .getByText(account.dashboard.orders)
        .getAttribute('aria-current')
    ).toBe('page');
    fireEvent.click(within(crumbs).getByRole('link', { name: account.title }));
    expect(globalThis.location.pathname).toBe('/cuenta/');
  });

  it('names the section of the breadcrumb: the panel for staff, the console for the owner', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/panel/');
    api.me.mockResolvedValue(ok(STAFF));
    renderApp();
    await screen.findByText(/Hola, /);
    const crumbs = screen.getByRole('navigation', {
      name: account.dashboard.breadcrumb,
    });
    // A console is a step under «Administración» (FC 052): Mi cuenta › Administración › Pedidos.
    expect(
      within(crumbs)
        .getAllByRole('link')
        .map((link) => link.textContent)
    ).toEqual([account.title, account.dashboard.admin]);
    expect(
      within(crumbs)
        .getByText(account.adminHub.cards.orders.name)
        .getAttribute('aria-current')
    ).toBe('page');
    expect(screen.queryByRole('button', { name: /Salir|Olvidar/ })).toBeNull();
    // «Administración» in the breadcrumb goes up to the hub, with the card of this console.
    fireEvent.click(
      within(crumbs).getByRole('link', { name: account.dashboard.admin })
    );
    expect(globalThis.location.pathname).toBe('/cuenta/administracion/');
    expect(
      await screen.findByRole('region', { name: account.adminHub.title })
    ).toBeTruthy();
  });

  it('opens the administration hub with a card for each console the account may open, and goes to it (FC 052 T1.1, T2.4)', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/administracion/');
    api.me.mockResolvedValue(
      ok({
        ...STAFF,
        roles: ['owner'],
        permissions: [
          'account:self',
          'orders:read',
          'catalog:write',
          'sellers:manage',
        ],
      })
    );
    renderApp();
    const hub = await screen.findByRole('region', {
      name: account.adminHub.title,
    });
    const cards = within(hub)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
    expect(cards).toEqual([
      '/cuenta/panel/',
      '/cuenta/catalogo/',
      '/cuenta/usuarios/',
    ]);
    // FC 103 T2.2: pointing at a card asks for its console ahead of the click.
    fireEvent.mouseEnter(within(hub).getAllByRole('link')[2]);
    expect(preloadConsole).toHaveBeenLastCalledWith(
      expect.objectContaining({ roles: ['owner'] }),
      'users',
      expect.objectContaining({ users: expect.any(Function) })
    );
    fireEvent.click(
      within(hub).getByRole('link', {
        name: new RegExp(account.adminHub.cards.products.name),
      })
    );
    // FC 078 T2.4: «Productos» opens the centre of the catalog, five cards and no tabs.
    expect(globalThis.location.pathname).toBe('/cuenta/catalogo/');
    const centre = await screen.findByRole('region', {
      name: account.catalog.sectionsLabel,
    });
    expect(within(centre).getAllByRole('link')).toHaveLength(5);
    expect(screen.queryByRole('tablist')).toBeNull();
    fireEvent.click(
      within(centre).getByRole('link', {
        name: new RegExp(account.catalog.center.products.name),
      })
    );
    expect(globalThis.location.pathname).toBe('/cuenta/catalogo/productos/');
    // The tab the address names is the one that opens, under … › Productos › Catálogo.
    expect(
      await screen.findByRole('tab', { name: 'Productos', selected: true })
    ).toBeTruthy();
    const crumbs = screen.getByRole('navigation', {
      name: account.dashboard.breadcrumb,
    });
    expect(
      within(crumbs)
        .getByText(account.catalog.center.products.crumb)
        .getAttribute('aria-current')
    ).toBe('page');
    const back = within(crumbs).getByRole('link', {
      name: account.adminHub.cards.products.name,
    });
    expect(back.getAttribute('href')).toBe('/cuenta/catalogo/');
    fireEvent.click(back);
    expect(globalThis.location.pathname).toBe('/cuenta/catalogo/');
    fireEvent.click(
      screen.getByRole('link', {
        name: new RegExp(account.catalog.center.products.name),
      })
    );
    // The tabs of the console change the address too, so the back button returns to the one before.
    fireEvent.click(screen.getByRole('tab', { name: /Propiedades/ }));
    expect(globalThis.location.pathname).toBe('/cuenta/catalogo/propiedades/');
  });

  it('shows a buyer no card, and sends them back to their orders when they ask for the hub (T2.4)', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/administracion/');
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    await screen.findByText(/Hola, /);
    expect(
      screen.queryByRole('region', { name: account.adminHub.title })
    ).toBeNull();
    expect(
      screen.queryAllByRole('link', {
        name: /Pedidos|Productos|Catálogo|Usuarios/,
      })
    ).toHaveLength(0);
  });
});

describe('account page (FC 028 F2)', () => {
  it('prerenders its heading and hydrates with the session', async () => {
    render(<AccountView locale="en" />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      getMessages('en').account.title
    );
    await screen.findByRole('heading', {
      name: getMessages('en').account.signIn.title,
    });
  });
});

describe('account area · passwords (FC 042 F2)', () => {
  /** The line of the live list for a text, and whether it reads «met». */
  const line = (text: string) => {
    const item = screen.getByText(text).closest('li');
    return item?.textContent?.startsWith(account.password.met) ?? false;
  };

  it('gives every password field its own eye, which shows and hides it (T1.3, T2.5)', async () => {
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    const input = screen.getByLabelText(
      account.signIn.password
    ) as HTMLInputElement;
    const eye = screen.getByRole('button', { name: account.password.show });
    expect([input.type, eye.getAttribute('aria-pressed')]).toEqual([
      'password',
      'false',
    ]);
    expect(eye.getAttribute('type')).toBe('button');
    fireEvent.click(eye);
    expect([input.type, eye.getAttribute('aria-pressed')]).toEqual([
      'text',
      'true',
    ]);
    expect(eye.getAttribute('aria-label')).toBe(account.password.hide);
    press(account.password.hide);
    expect(input.type).toBe('password');
    press(account.signIn.toRegister);
    expect(screen.getAllByRole('button', { name: /contraseña/i })).toHaveLength(
      2
    );
    press(account.password.showRepeat);
    expect(
      (screen.getByLabelText(account.register.confirm) as HTMLInputElement).type
    ).toBe('text');
  });

  it('guides the e-mail and the password fields, and ties the live rules to the new ones (FC 050 T2.2)', async () => {
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    const hint = (control: HTMLElement) =>
      document.getElementById(`${control.id}-hint`)?.textContent;
    const said = (field: { description: string; example: string }) =>
      `${field.description} ${account.exampleLabel}: ${field.example}`;
    const email = screen.getByLabelText(account.signIn.email);
    expect(hint(email)).toBe(said(account.fields.email));
    const current = screen.getByLabelText(account.signIn.password);
    expect(hint(current)).toBe(said(account.password.fields.current));
    expect(current.getAttribute('aria-describedby')).toBe(`${current.id}-hint`);
    press(account.signIn.toRegister);
    const fullName = screen.getByLabelText(account.register.fullName);
    expect(hint(fullName)).toBe(said(account.fields.fullName));
    const fresh = screen.getByLabelText(account.register.password);
    expect(hint(fresh)).toBe(said(account.password.fields.new));
    expect(fresh.getAttribute('aria-describedby')).toMatch(
      /^\S+-password-hint \S+-rules$/
    );
    const repeat = screen.getByLabelText(account.register.confirm);
    expect(hint(repeat)).toBe(said(account.password.fields.repeat));
    expect(repeat.getAttribute('aria-describedby')).toMatch(
      /^\S+-confirm-hint \S+-rules$/
    );
  });

  it('marks each rule met or missing as the person types, in words and with the icon (T1.4)', async () => {
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    press(account.signIn.toRegister);
    const list = screen
      .getByText(account.password.rulesTitle)
      .closest('[aria-live]');
    expect(list?.getAttribute('aria-live')).toBe('polite');
    expect(line(account.password.rules.length)).toBe(false);
    type(account.register.fullName, 'Ana Flores');
    type(account.register.password, 'Ana-Flores7#Sur');
    expect(
      ['length', 'uppercase', 'lowercase', 'digit', 'symbol', 'personal'].map(
        (rule) =>
          line(
            account.password.rules[rule as keyof typeof account.password.rules]
          )
      )
    ).toEqual([true, true, true, true, true, false]);
    expect(line(account.password.match)).toBe(false);
    type(account.register.confirm, 'Ana-Flores7#Sur');
    expect(line(account.password.match)).toBe(true);
  });

  it('asks for a reset link with the e-mail typed, and answers the same either way (T1.1)', async () => {
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    type(account.signIn.email, 'ana@example.test ');
    press(account.signIn.forgot);
    await screen.findByRole('heading', { name: account.forgot.title });
    expect(
      (screen.getByLabelText(account.forgot.email) as HTMLInputElement).value
    ).toBe('ana@example.test');
    api.forgotPassword.mockResolvedValueOnce(no('rate_limited'));
    press(account.forgot.submit);
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        account.errors.rate_limited
      )
    );
    api.forgotPassword.mockResolvedValueOnce(
      ok({ ok: true, message: 'neutral' })
    );
    press(account.forgot.submit);
    await screen.findByText(
      account.forgot.sent.replace('{email}', 'ana@example.test')
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.forgotPassword).toHaveBeenLastCalledWith('ana@example.test');
    type(account.forgot.email, ' ');
    press(account.forgot.submit);
    expect(screen.getByRole('alert').textContent).toBe(account.errors.required);
    fireEvent.click(screen.getByRole('button', { name: account.dismiss }));
    expect(screen.queryByRole('alert')).toBeNull();
    press(account.forgot.back);
    await screen.findByRole('heading', { name: account.signIn.title });
  });

  it('opens the reset form from the mailed link, drops the token from the address and sets the password (T1.2)', async () => {
    const token = 'a'.repeat(64);
    globalThis.history.replaceState(
      null,
      '',
      `/cuenta/?action=reset-password&token=${token}`
    );
    api.checkReset.mockResolvedValueOnce(
      ok({ email: BUYER.email, fullName: BUYER.fullName })
    );
    renderApp();
    await screen.findByRole('heading', { name: account.reset.title });
    expect(globalThis.location.search).toBe('');
    expect(api.me).not.toHaveBeenCalled();
    // Enmienda 2: the link names its account, and the personal rule is checked against it.
    await screen.findByText(`Cambiando la contraseña de ${BUYER.email}`);
    expect(api.checkReset).toHaveBeenCalledWith(token);
    expect(screen.getByText(account.password.rules.personal)).toBeTruthy();
    const submit = () =>
      screen.getByRole('button', {
        name: account.reset.submit,
      }) as HTMLButtonElement;
    expect(submit().disabled).toBe(true);
    type(account.reset.password, 'Ana-Flores-Nevado7#');
    type(account.reset.confirm, 'Ana-Flores-Nevado7#');
    expect(submit().disabled).toBe(true);
    type(account.reset.password, STRONG);
    type(account.reset.confirm, STRONG);
    api.resetPassword.mockResolvedValueOnce(no('PASSWORD_BREACHED'));
    press(account.reset.submit);
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        account.errors.PASSWORD_BREACHED
      )
    );
    expect(screen.queryByText(account.reset.again)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: account.dismiss }));
    expect(screen.queryByRole('alert')).toBeNull();
    // A link spent meanwhile is refused at the save, which offers another.
    api.resetPassword.mockResolvedValueOnce(no('RESET_TOKEN_INVALID'));
    press(account.reset.submit);
    await screen.findByText(account.reset.again);
    expect(screen.getByRole('alert').textContent).toBe(
      account.errors.RESET_TOKEN_INVALID
    );
    api.resetPassword.mockResolvedValueOnce(ok({ ok: true }));
    press(account.reset.submit);
    await screen.findByText(account.reset.done.replace('{email}', BUYER.email));
    expect(api.resetPassword).toHaveBeenLastCalledWith({
      token,
      password: STRONG,
    });
  });

  it('welcomes an invited person and, when the invitation died, asks them to have it resent (FC 100 T1.3)', async () => {
    globalThis.history.replaceState(
      null,
      '',
      `/cuenta/?action=reset-password&token=${'e'.repeat(64)}&invite=1`
    );
    api.checkReset.mockResolvedValueOnce(
      ok({ email: BUYER.email, fullName: BUYER.fullName })
    );
    renderApp();
    await screen.findByRole('heading', { name: account.reset.welcomeTitle });
    expect(screen.getByText(account.reset.welcomeIntro)).toBeTruthy();
    expect(globalThis.location.search).toBe('');
    await screen.findByText(`Cambiando la contraseña de ${BUYER.email}`);
    cleanup();
    globalThis.history.replaceState(
      null,
      '',
      `/cuenta/?action=reset-password&token=${'f'.repeat(64)}&invite=1`
    );
    api.checkReset.mockResolvedValueOnce(no('RESET_TOKEN_INVALID'));
    renderApp();
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        account.reset.welcomeExpired
      )
    );
  });

  it('offers another link when the mailed one expired or was used, asking no password', async () => {
    globalThis.history.replaceState(
      null,
      '',
      `/cuenta/?action=reset-password&token=${'b'.repeat(64)}`
    );
    api.checkReset.mockResolvedValueOnce(no('RESET_TOKEN_INVALID'));
    renderApp();
    await screen.findByRole('heading', { name: account.reset.title });
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        account.errors.RESET_TOKEN_INVALID
      )
    );
    expect(screen.queryByLabelText(account.reset.password)).toBeNull();
    expect(screen.queryByText(account.reset.checking)).toBeNull();
    press(account.reset.again);
    await screen.findByRole('heading', { name: account.forgot.title });
  });

  it('spends a link that died after it was checked: the refusal offers another', async () => {
    globalThis.history.replaceState(
      null,
      '',
      `/cuenta/?action=reset-password&token=${'c'.repeat(64)}`
    );
    api.checkReset.mockResolvedValueOnce(
      ok({ email: BUYER.email, fullName: BUYER.fullName })
    );
    api.resetPassword.mockResolvedValueOnce(no('RESET_TOKEN_INVALID'));
    renderApp();
    await screen.findByText(`Cambiando la contraseña de ${BUYER.email}`);
    type(account.reset.password, STRONG);
    type(account.reset.confirm, STRONG);
    press(account.reset.submit);
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        account.errors.RESET_TOKEN_INVALID
      )
    );
    expect(screen.getByText(account.reset.again)).toBeTruthy();
  });

  it('drops a late answer of the check once the form is gone', async () => {
    globalThis.history.replaceState(
      null,
      '',
      `/cuenta/?action=reset-password&token=${'d'.repeat(64)}`
    );
    const late =
      Promise.withResolvers<Awaited<ReturnType<typeof checkReset>>>();
    const answer = late.resolve;
    api.checkReset.mockReturnValueOnce(late.promise);
    const { unmount } = renderApp();
    await screen.findByRole('heading', { name: account.reset.title });
    // While the API has not answered, the form says it is checking the link.
    expect(screen.getByText(account.reset.checking)).toBeTruthy();
    unmount();
    answer(ok({ email: BUYER.email, fullName: BUYER.fullName }));
    await Promise.resolve();
    expect(api.checkReset).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a malformed token', '/cuenta/?action=reset-password&token=not-a-token'],
    ['no token at all', '/cuenta/?action=reset-password'],
  ])(
    'opens the form that asks for a new link, with why, when the reset link has %s (FC 062 T2.1)',
    async (_case, address) => {
      globalThis.history.replaceState(null, '', address);
      renderApp();
      await screen.findByRole('heading', { name: account.forgot.title });
      expect(screen.getByText(account.reset.missingLink)).toBeTruthy();
      expect(globalThis.location.search).toBe('');
      expect(api.me).not.toHaveBeenCalled();
    }
  );
});

describe('panel of users and roles, the staff tab (FC 072 F2, T1.1, T2.1, T2.2)', () => {
  const t = account.users;
  const OWNER = {
    ...BUYER,
    fullName: 'GrayMan',
    roles: ['owner'],
    permissions: [
      'account:self',
      'orders:read',
      'sellers:manage',
      'roles:manage',
    ],
  };
  const ADMIN = {
    ...BUYER,
    fullName: 'Zoe Admin',
    roles: ['admin'],
    permissions: ['account:self', 'sellers:manage'],
  };
  const role = (id: string, name: string, over: object = {}) => ({
    id,
    name,
    description: null,
    isActive: true,
    isSystem: false,
    assignableByAdmin: true,
    permissions: ['account:self'],
    ...over,
  });
  const ROLES = [
    role('owner', 'Dueño', { isSystem: true, assignableByAdmin: false }),
    role('customer', 'Cliente', { isSystem: true, assignableByAdmin: false }),
    role('admin', 'Administrador', { assignableByAdmin: false }),
    role('staff_orders', 'Vendedor'),
    role('staff_catalog', 'Staff · Catálogo'),
    role('retired', 'Retirado', { isActive: false }),
  ];
  const OWNER_ROW = {
    id: OWNER.id,
    email: 'owner@example.test',
    fullName: 'GrayMan',
    roles: ['customer', 'owner'],
    isActive: true,
    totpEnabled: true,
    createdAt: '2026-11-11T18:00:00.000Z',
  };
  const ZOE = {
    ...OWNER_ROW,
    id: 'a0000000-0000-4000-8000-000000000002',
    email: 'zoe@example.test',
    fullName: 'Zoe Admin',
    roles: ['admin', 'customer'],
    totpEnabled: false,
  };
  const LEO = {
    ...ZOE,
    id: 'a0000000-0000-4000-8000-000000000003',
    email: 'leo@example.test',
    fullName: 'Leo Vendedor',
    roles: ['customer', 'staff_orders'],
    isActive: false,
  };
  const accounts = (...items: (typeof OWNER_ROW)[]) => ok({ items });
  const rolesAnswer = () => ok({ items: ROLES, catalog: ['account:self'] });

  /** Opens the panel as `who`, with these accounts listed. */
  async function openPanel(who: typeof OWNER, ...items: (typeof OWNER_ROW)[]) {
    globalThis.history.replaceState(null, '', '/cuenta/usuarios/');
    api.me.mockResolvedValue(ok(who));
    api.listStaffUsers.mockResolvedValue(accounts(...items));
    api.listStaffRoles.mockResolvedValue(rolesAnswer());
    renderApp();
    await screen.findByText(t.caption);
  }

  const inviteForm = () =>
    screen.getByRole('heading', { name: t.new }).closest('form') as HTMLElement;

  it('STAFF_LIST_GRANTED · shows the owner the panel, the roles by name and the owner row without controls', async () => {
    await openPanel(OWNER, OWNER_ROW, ZOE, LEO);
    expect(
      screen
        .getByText(account.dashboard.users, { selector: 'li' })
        .getAttribute('aria-current')
    ).toBe('page');
    const rows = screen.getAllByRole('row').map((row) => row.textContent);
    expect(rows[1]).toBe(
      `GrayManowner@example.testDueño${t.active}${t.twoStepOn}${t.protected}`
    );
    expect(rows[2]).toContain(
      `Zoe Adminzoe@example.testAdministrador${t.active}${t.twoStepOff}`
    );
    expect(rows[3]).toContain(`Vendedor${t.inactive}`);
    // T2.1: nothing on the page can switch the owner off or change its roles.
    expect(
      screen.queryByRole('button', { name: `${t.deactivate}: GrayMan` })
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: `${t.changeRoles}: GrayMan` })
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: `${t.activate}: Leo Vendedor` })
    ).toBeTruthy();
  });

  it('offers the owner every role it may give, and an administrator only those marked for it (T2.2)', async () => {
    await openPanel(OWNER, OWNER_ROW);
    const names = (form: HTMLElement) =>
      within(form)
        .getAllByRole('checkbox')
        .map((box) => box.parentElement?.textContent);
    expect(names(inviteForm())).toEqual([
      'Administrador',
      'Vendedor',
      'Staff · Catálogo',
    ]);
    cleanup();
    await openPanel(ADMIN, LEO);
    expect(names(inviteForm())).toEqual(['Vendedor', 'Staff · Catálogo']);
  });

  it('STAFF_LIST_NO_PERMISSION · offers no panel to an account without sellers:manage, even at its path', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/usuarios/');
    api.me.mockResolvedValue(
      ok({ ...ADMIN, permissions: ['account:self', 'orders:read'] })
    );
    renderApp();
    expect(
      (
        await screen.findByText(account.dashboard.orders, { selector: 'li' })
      ).getAttribute('aria-current')
    ).toBe('page');
    expect(screen.queryByText(account.dashboard.users)).toBeNull();
    expect(api.listStaffUsers).not.toHaveBeenCalled();
  });

  it('invites a person with a role, with no password field, and says where the link went', async () => {
    await openPanel(OWNER, OWNER_ROW);
    expect(document.querySelector('input[type="password"]')).toBeNull();
    type(t.name, '  Leo Vendedor ');
    type(t.email, ' leo@example.test ');
    fireEvent.click(within(inviteForm()).getByLabelText('Vendedor'));
    api.inviteStaffUser.mockResolvedValue(ok(LEO));
    api.listStaffUsers.mockResolvedValue(accounts(OWNER_ROW, LEO));
    press(t.invite);
    // FC 100 T1.2: the button waits and the notice says what is under way until the API answers.
    expect(screen.getByRole('button', { name: t.inviting })).toBeTruthy();
    expect(
      screen.getByText('Enviando la invitación a leo@example.test…')
    ).toBeTruthy();
    await screen.findByText(
      'Listo. Invitamos a Leo Vendedor (leo@example.test) con los roles: Vendedor. El enlace dura 24 horas.'
    );
    expect(api.inviteStaffUser).toHaveBeenCalledWith({
      email: 'leo@example.test',
      fullName: 'Leo Vendedor',
      roles: ['staff_orders'],
    });
    expect(await screen.findByText('leo@example.test')).toBeTruthy();
    expect((screen.getByLabelText(t.email) as HTMLInputElement).value).toBe('');
  });

  it('asks for at least one role and sends nothing without it', async () => {
    await openPanel(OWNER, OWNER_ROW);
    type(t.name, 'Leo Vendedor');
    type(t.email, 'leo@example.test');
    press(t.invite);
    expect(await screen.findByText(t.noRoles)).toBeTruthy();
    expect(api.inviteStaffUser).not.toHaveBeenCalled();
  });

  /** The next panel opens in a business with two stores (FC 131). */
  function severalStores() {
    const store = (id: number, name: string) => ({
      id,
      code: `TIENDA_${id}`,
      name,
      isWebFulfillment: id === 4,
      isActive: true,
    });
    vi.mocked(listLocations).mockResolvedValueOnce({
      ok: true,
      data: { items: [store(4, 'Bodega'), store(7, 'Tienda Centro')] },
    });
  }

  it('asks in which stores a person works when there are several, and sends them (FC 131)', async () => {
    severalStores();
    await openPanel(OWNER, OWNER_ROW);
    const stores = await within(inviteForm()).findByRole('group', {
      name: t.storesField,
    });
    type(t.name, 'Leo Vendedor');
    type(t.email, 'leo@example.test');
    fireEvent.click(within(inviteForm()).getByLabelText('Vendedor'));
    press(t.invite);
    expect(await screen.findByText(t.noStores)).toBeTruthy();
    expect(api.inviteStaffUser).not.toHaveBeenCalled();
    fireEvent.click(within(stores).getByLabelText('Tienda Centro'));
    api.inviteStaffUser.mockResolvedValue(ok(LEO));
    api.listStaffUsers.mockResolvedValue(accounts(OWNER_ROW, LEO));
    press(t.invite);
    await waitFor(() =>
      expect(api.inviteStaffUser).toHaveBeenCalledWith({
        email: 'leo@example.test',
        fullName: 'Leo Vendedor',
        roles: ['staff_orders'],
        locationIds: [7],
      })
    );
    expect(await screen.findByText('leo@example.test')).toBeTruthy();
  });

  it('changes the stores of a person starting from the ones held, never with none (FC 131)', async () => {
    severalStores();
    const works = { ...LEO, locationIds: [4] };
    await openPanel(
      OWNER,
      OWNER_ROW,
      { ...ZOE, locationIds: [4] } as never,
      works
    );
    const open = await screen.findByRole('button', {
      name: `${t.changeStores}: Leo Vendedor`,
    });
    // An administrator reaches every store: there is nothing to choose.
    expect(
      screen.queryByRole('button', { name: `${t.changeStores}: Zoe Admin` })
    ).toBeNull();
    fireEvent.click(open);
    const form = screen
      .getByText('Tiendas de Leo Vendedor')
      .closest('form') as HTMLElement;
    const box = (name: string) =>
      within(form).getByLabelText(name) as HTMLInputElement;
    expect([box('Bodega').checked, box('Tienda Centro').checked]).toEqual([
      true,
      false,
    ]);
    expect(within(form).queryByText(t.storesOff)).toBeNull();
    const save = within(form).getByRole('button', { name: t.saveStores });
    fireEvent.click(box('Bodega'));
    fireEvent.click(save);
    expect(await screen.findByText(t.noStores)).toBeTruthy();
    expect(api.updateStaffUser).not.toHaveBeenCalled();
    fireEvent.click(box('Tienda Centro'));
    api.updateStaffUser.mockResolvedValue(ok({ ...works, locationIds: [7] }));
    fireEvent.click(save);
    await screen.findByText(
      'Listo. Quedaron guardadas las tiendas de Leo Vendedor.'
    );
    expect(api.updateStaffUser).toHaveBeenCalledWith(LEO.id, {
      locationIds: [7],
    });
    await waitFor(() =>
      expect(screen.queryByText('Tiendas de Leo Vendedor')).toBeNull()
    );
  });

  it('warns before saving takes away a store that is switched off, and offers no change without knowing the stores (FC 131)', async () => {
    severalStores();
    await openPanel(OWNER, { ...LEO, locationIds: [7, 9] } as never, {
      ...LEO,
      id: 'a0000000-0000-4000-8000-000000000009',
      fullName: 'Ana Antes',
    });
    fireEvent.click(
      await screen.findByRole('button', {
        name: `${t.changeStores}: Leo Vendedor`,
      })
    );
    expect(screen.getByText(t.storesOff)).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: `${t.changeStores}: Ana Antes` })
    ).toBeNull();
  });

  it('keeps what was typed and names the refusal when the invitation is refused', async () => {
    await openPanel(OWNER, OWNER_ROW, LEO);
    type(t.name, 'Leo Vendedor');
    type(t.email, 'leo@example.test');
    fireEvent.click(within(inviteForm()).getByLabelText('Vendedor'));
    api.inviteStaffUser.mockResolvedValue(no('STAFF_ALREADY_EXISTS'));
    press(t.invite);
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        t.errors.STAFF_ALREADY_EXISTS
      )
    );
    expect((screen.getByLabelText(t.email) as HTMLInputElement).value).toBe(
      'leo@example.test'
    );
    expect(api.listStaffUsers).toHaveBeenCalledTimes(1);
  });

  it('switches an account off and on, reloading the list each time (T2.3)', async () => {
    await openPanel(OWNER, OWNER_ROW, ZOE, LEO);
    api.updateStaffUser.mockResolvedValue(ok({ ...ZOE, isActive: false }));
    press(`${t.deactivate}: Zoe Admin`);
    expect(
      screen.getByText('Guardando los cambios de Zoe Admin…')
    ).toBeTruthy();
    await screen.findByText(
      'Listo. Desactivamos la cuenta de Zoe Admin; ya no puede entrar al panel.'
    );
    expect(api.updateStaffUser).toHaveBeenLastCalledWith(ZOE.id, {
      isActive: false,
    });
    api.updateStaffUser.mockResolvedValue(ok({ ...LEO, isActive: true }));
    press(`${t.activate}: Leo Vendedor`);
    await screen.findByText('Listo. Activamos la cuenta de Leo Vendedor.');
    await waitFor(() =>
      expect(api.updateStaffUser).toHaveBeenLastCalledWith(LEO.id, {
        isActive: true,
      })
    );
    await waitFor(() => expect(api.listStaffUsers).toHaveBeenCalledTimes(3));
  });

  it('changes the roles of an account: the form comes with what it holds, saves what is ticked and closes', async () => {
    await openPanel(OWNER, OWNER_ROW, LEO);
    press(`${t.changeRoles}: Leo Vendedor`);
    const form = screen
      .getByText(`Roles de Leo Vendedor`)
      .closest('form') as HTMLElement;
    expect(
      (within(form).getByLabelText('Vendedor') as HTMLInputElement).checked
    ).toBe(true);
    expect(
      (within(form).getByLabelText('Staff · Catálogo') as HTMLInputElement)
        .checked
    ).toBe(false);
    fireEvent.click(within(form).getByLabelText('Staff · Catálogo'));
    api.updateStaffUser.mockResolvedValue(
      ok({ ...LEO, roles: ['customer', 'staff_orders', 'staff_catalog'] })
    );
    fireEvent.click(within(form).getByRole('button', { name: t.saveRoles }));
    await screen.findByText(
      'Listo. Leo Vendedor ahora tiene los roles: Vendedor, Staff · Catálogo.'
    );
    expect(api.updateStaffUser).toHaveBeenCalledWith(LEO.id, {
      roles: ['staff_orders', 'staff_catalog'],
    });
    await waitFor(() =>
      expect(screen.queryByText('Roles de Leo Vendedor')).toBeNull()
    );
  });

  it('sends nothing when every role is unticked, and keeps the form open until it is cancelled', async () => {
    await openPanel(OWNER, OWNER_ROW, LEO);
    press(`${t.changeRoles}: Leo Vendedor`);
    const form = screen
      .getByText('Roles de Leo Vendedor')
      .closest('form') as HTMLElement;
    fireEvent.click(within(form).getByLabelText('Vendedor'));
    fireEvent.click(within(form).getByRole('button', { name: t.saveRoles }));
    expect(api.updateStaffUser).not.toHaveBeenCalled();
    expect(screen.getByText('Roles de Leo Vendedor')).toBeTruthy();
    fireEvent.click(within(form).getByRole('button', { name: t.cancel }));
    expect(screen.queryByText('Roles de Leo Vendedor')).toBeNull();
  });

  it('names the refusal and keeps the form open when the roles are refused', async () => {
    await openPanel(ADMIN, LEO);
    press(`${t.changeRoles}: Leo Vendedor`);
    const form = screen
      .getByText('Roles de Leo Vendedor')
      .closest('form') as HTMLElement;
    api.updateStaffUser.mockResolvedValue(no('ADMIN_CANNOT_ELEVATE_ADMIN'));
    fireEvent.click(within(form).getByRole('button', { name: t.saveRoles }));
    await screen.findByText(t.errors.ADMIN_CANNOT_ELEVATE_ADMIN);
    expect(screen.getByText('Roles de Leo Vendedor')).toBeTruthy();
  });

  it('shows the roles by their id and offers none to give when the roles cannot be read', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/usuarios/');
    api.me.mockResolvedValue(ok(OWNER));
    api.listStaffUsers.mockResolvedValue(accounts(OWNER_ROW, LEO));
    api.listStaffRoles.mockResolvedValue(no('unknown'));
    renderApp();
    await screen.findByText(t.caption);
    expect(screen.getAllByRole('row')[2].textContent).toContain('staff_orders');
    expect(within(inviteForm()).queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('resends the invitation only to someone active who has not finished joining (FC 100 O1)', async () => {
    await openPanel(OWNER, OWNER_ROW, ZOE, LEO);
    // Leo is switched off and the owner finished joining long ago: neither row offers it.
    expect(
      screen.queryByRole('button', { name: `${t.resend}: Leo Vendedor` })
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: `${t.resend}: GrayMan` })
    ).toBeNull();
    const late =
      Promise.withResolvers<Awaited<ReturnType<typeof resendStaffInvite>>>();
    api.resendStaffInvite.mockReturnValueOnce(late.promise);
    press(`${t.resend}: Zoe Admin`);
    // A second press while the first is under way sends nothing more.
    const button = screen.getByRole('button', {
      name: `${t.resend}: Zoe Admin`,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(
      screen.getByText(
        'Reenviando la invitación a Zoe Admin (zoe@example.test)…'
      )
    ).toBeTruthy();
    late.resolve(ok(ZOE));
    await screen.findByText(
      'Listo. Enviamos una invitación nueva a Zoe Admin (zoe@example.test). Dura 24 horas y el enlace anterior ya no sirve.'
    );
    expect(api.resendStaffInvite).toHaveBeenCalledTimes(1);
    expect(api.resendStaffInvite).toHaveBeenCalledWith(ZOE.id);
    await waitFor(() => expect(api.listStaffUsers).toHaveBeenCalledTimes(2));
  });

  it('names the refusal of a resend and lets the notice be closed', async () => {
    await openPanel(OWNER, OWNER_ROW, ZOE);
    api.resendStaffInvite.mockResolvedValueOnce(no('STAFF_ALREADY_ONBOARDED'));
    press(`${t.resend}: Zoe Admin`);
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        t.errors.STAFF_ALREADY_ONBOARDED
      )
    );
    expect(api.listStaffUsers).toHaveBeenCalledTimes(1);
    press(t.dismiss);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says why the list could not be read, by its code or generically', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/usuarios/');
    api.me.mockResolvedValue(ok(OWNER));
    api.listStaffUsers.mockResolvedValue(no('ACTOR_UNAUTHORIZED'));
    api.listStaffRoles.mockResolvedValue(rolesAnswer());
    renderApp();
    await screen.findByText(t.errors.ACTOR_UNAUTHORIZED);
    expect(screen.getByText(t.loading)).toBeTruthy();
    cleanup();
    api.listStaffUsers.mockResolvedValue(no('invalid'));
    renderApp();
    await screen.findByText(t.errors.unknown);
  });
});

describe('account area · the header hint (FC 046 T1.1, T2.2)', () => {
  const KEY = 'yekora_session_first_name_v1';

  afterEach(() => {
    localStorage.clear();
  });

  it('keeps only the first name when the session is confirmed', async () => {
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    await screen.findByText('Hola, Ana Flores');
    expect(localStorage.getItem(KEY)).toBe('Ana');
  });

  it('erases a stale hint when there is no session', async () => {
    localStorage.setItem(KEY, 'Ana');
    api.me.mockResolvedValue(no('SESSION_INVALID_OR_EXPIRED'));
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('shows the sign-in form when the header, or another tab, erases the hint: the session is over', async () => {
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    await screen.findByText('Hola, Ana Flores');
    // A change that leaves a hint (another tab signed in as someone) does not end this session.
    act(() => {
      globalThis.dispatchEvent(new StorageEvent('storage', { key: KEY }));
    });
    expect(screen.getByText('Hola, Ana Flores')).toBeTruthy();
    localStorage.removeItem(KEY);
    act(() => {
      globalThis.dispatchEvent(new StorageEvent('storage', { key: KEY }));
    });
    expect(
      await screen.findByRole('heading', { name: account.signIn.title })
    ).toBeTruthy();
  });

  it('leaves a form the person is filling in alone when the hint changes', async () => {
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    press(account.signIn.toRegister);
    act(() => {
      globalThis.dispatchEvent(new StorageEvent('storage', { key: KEY }));
    });
    expect(
      screen.getByRole('heading', { name: account.register.title })
    ).toBeTruthy();
  });
});

describe('account area · sign-up from the header (FC 047)', () => {
  it('opens the sign-up form when the address asks for it, and takes the request out of the address', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/?action=register');
    renderApp();
    expect(
      await screen.findByRole('heading', { name: account.register.title })
    ).toBeTruthy();
    expect(globalThis.location.search).toBe('');
    expect(globalThis.location.pathname).toBe('/cuenta/');
  });

  it('opens the sign-up form when the header asks for it from inside the area', async () => {
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    globalThis.history.pushState(null, '', '/cuenta/?action=register');
    act(() => {
      globalThis.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(
      await screen.findByRole('heading', { name: account.register.title })
    ).toBeTruthy();
    expect(globalThis.location.search).toBe('');
  });

  it('leaves a signed-in person where they are when the sign-up form is asked for', async () => {
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    await screen.findByText(/Hola, /);
    globalThis.history.pushState(null, '', '/cuenta/?action=register');
    act(() => {
      globalThis.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(
      screen.queryByRole('heading', { name: account.register.title })
    ).toBeNull();
    expect(screen.getByText(/Hola, /)).toBeTruthy();
  });
});

/**
 * The inventory and pricing consoles load on demand: their first import can take longer than the
 * default second of `findBy*` on a busy machine (it failed so in the pre-commit), so wait for the
 * module, not for the clock.
 */
const LAZY_CONSOLE = { timeout: 10_000 };

describe('shipping console of the area (FC 061 F1, T2.4)', () => {
  const ADMIN = {
    ...BUYER,
    fullName: 'Zoe Admin',
    roles: ['admin'],
    permissions: ['account:self', 'shipping:manage'],
  };
  const VIEW = {
    config: {
      strategyId: 2,
      isFreeShippingActive: false,
      freeShippingThresholdMxnCents: null,
    },
    strategies: [],
    classes: [],
    zones: [],
    rules: [],
  };

  it('opens /envios/ under Administración for an account with shipping:manage', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/envios/');
    api.me.mockResolvedValue(ok(ADMIN));
    vi.mocked(readShippingAdmin).mockResolvedValue(ok(VIEW));
    renderApp();
    await screen.findByText(account.shipping.strategyTitle);
    expect(
      screen
        .getByText(account.adminHub.cards.shipping.name, { selector: 'li' })
        .getAttribute('aria-current')
    ).toBe('page');
    expect(screen.getByText(account.dashboard.admin)).toBeTruthy();
  });

  it('hands the catalog the way to the inventory only with inventory:read (FC 084 T2.8)', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/catalogo/');
    api.me.mockResolvedValue(
      ok({
        ...ADMIN,
        permissions: ['account:self', 'catalog:write', 'inventory:read'],
      })
    );
    renderApp();
    expect(
      await screen.findByRole('region', {
        name: account.catalog.sectionsLabel,
      })
    ).toBeTruthy();
  });

  it('opens /inventario/ under Administración with inventory:read (FC 084 T2.8)', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/inventario/');
    api.me.mockResolvedValue(
      ok({ ...ADMIN, permissions: ['account:self', 'inventory:read'] })
    );
    vi.mocked(listStock).mockResolvedValue(
      ok({ items: [], nextCursor: null, hasMore: false, limit: 50 })
    );
    renderApp();
    await screen.findByText(account.inventory.summary.empty, {}, LAZY_CONSOLE);
    expect(
      screen
        .getByText(account.adminHub.cards.inventory.name, { selector: 'li' })
        .getAttribute('aria-current')
    ).toBe('page');
    expect(screen.getByText(account.dashboard.admin)).toBeTruthy();
  });

  it('opens /promociones/ under Administración with pricing:read, read-only without pricing:write (FC 085 T2.7)', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/promociones/');
    api.me.mockResolvedValue(
      ok({ ...ADMIN, permissions: ['account:self', 'pricing:read'] })
    );
    vi.mocked(listPromotions).mockResolvedValue(
      ok({ items: [], nextCursor: null, hasMore: false, limit: 50 })
    );
    renderApp();
    await screen.findByText(account.pricing.emptyPromos, {}, LAZY_CONSOLE);
    expect(
      screen
        .getByText(account.adminHub.cards.pricing.name, { selector: 'li' })
        .getAttribute('aria-current')
    ).toBe('page');
    expect(
      screen.queryByRole('button', { name: account.pricing.newPromo })
    ).toBeNull();
  });

  it('opens /clientes/ under Administración with crm:read, read-only without crm:write (FC 087 T2.7)', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/clientes/');
    api.me.mockResolvedValue(
      ok({ ...ADMIN, permissions: ['account:self', 'crm:read'] })
    );
    const empty = { items: [], nextCursor: null, hasMore: false, limit: 50 };
    vi.mocked(listCustomers).mockResolvedValue(ok(empty));
    vi.mocked(listCrmTags).mockResolvedValue(ok(empty));
    renderApp();
    await screen.findByText(account.crm.table.empty, {}, LAZY_CONSOLE);
    expect(
      screen
        .getByText(account.nav.crm, { selector: 'li' })
        .getAttribute('aria-current')
    ).toBe('page');
    expect(screen.getByText(account.dashboard.admin)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: account.crm.tabs.tags }));
    expect(await screen.findByText(account.crm.tags.empty)).toBeTruthy();
    expect(screen.queryByLabelText(account.crm.tags.slugLabel)).toBeNull();
  });

  it('opens /campanas/ under Administración with campaigns:read, read-only without campaigns:write (FC 088 T2.7)', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/campanas/');
    api.me.mockResolvedValue(
      ok({ ...ADMIN, permissions: ['account:self', 'campaigns:read'] })
    );
    vi.mocked(listCampaigns).mockResolvedValue(
      ok({ items: [], nextCursor: null, hasMore: false, limit: 50 })
    );
    vi.mocked(readDeliverability).mockResolvedValue({
      ok: false,
      reason: 'timeout',
    });
    renderApp();
    await screen.findByText(account.campaigns.list.empty, {}, LAZY_CONSOLE);
    expect(
      screen
        .getByText(account.nav.campaigns, { selector: 'li' })
        .getAttribute('aria-current')
    ).toBe('page');
    expect(screen.getByText(account.dashboard.admin)).toBeTruthy();
    expect(
      screen.queryByLabelText(account.campaigns.form.nameLabel)
    ).toBeNull();
  });

  it('opens /retencion/ under Administración with orders:retention, and its orders instead without it (FC 095 T2.5)', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/retencion/');
    api.me.mockResolvedValue(
      ok({ ...ADMIN, permissions: ['account:self', 'orders:retention'] })
    );
    vi.mocked(previewRetention).mockResolvedValue(
      ok({
        cutoff: '2026-01-01T06:00:00.000Z',
        count: 0,
        oldest: null,
        newest: null,
        orderNumbers: [],
      })
    );
    renderApp();
    await screen.findByText(account.retention.preview.empty, {}, LAZY_CONSOLE);
    expect(
      screen
        .getByText(account.nav.retention, { selector: 'li' })
        .getAttribute('aria-current')
    ).toBe('page');
    expect(screen.getByText(account.dashboard.admin)).toBeTruthy();
    cleanup();
    vi.mocked(previewRetention).mockClear();
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    await screen.findByText(/Hola, /);
    expect(screen.queryByText(account.retention.title)).toBeNull();
    expect(previewRetention).not.toHaveBeenCalled();
  });

  it('opens /correos/ under Administración with mail:templates, and its orders instead without it (FC 102 F0)', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/correos/');
    api.me.mockResolvedValue(
      ok({ ...ADMIN, permissions: ['account:self', 'mail:templates'] })
    );
    vi.mocked(listMailTemplates).mockResolvedValue({
      ok: false,
      reason: 'offline',
    });
    renderApp();
    await screen.findByText(account.mailTemplates.error, {}, LAZY_CONSOLE);
    expect(
      screen
        .getByText(account.adminHub.cards.mailTemplates.name, {
          selector: 'li',
        })
        .getAttribute('aria-current')
    ).toBe('page');
    expect(screen.getByText(account.dashboard.admin)).toBeTruthy();
    cleanup();
    vi.mocked(listMailTemplates).mockClear();
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    await screen.findByText(/Hola, /);
    expect(screen.queryByText(account.mailTemplates.intro)).toBeNull();
    expect(listMailTemplates).not.toHaveBeenCalled();
  });

  it('opens /operacion/ under Administración with users:manage, and its orders instead without it (FC 099 T2.2)', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/operacion/');
    api.me.mockResolvedValue(
      ok({ ...ADMIN, permissions: ['account:self', 'users:manage'] })
    );
    vi.mocked(readModeHistory).mockResolvedValue(
      ok({ currentMode: 'sandbox', pendingDeployment: null, tickets: [] })
    );
    renderApp();
    await screen.findByText(account.operations.history.empty, {}, LAZY_CONSOLE);
    expect(
      screen
        .getByText(account.nav.operations, { selector: 'li' })
        .getAttribute('aria-current')
    ).toBe('page');
    expect(screen.getByText(account.dashboard.admin)).toBeTruthy();
    // An administrator asks, but is never offered the confirmation (FC 075: the owner alone).
    expect(screen.getByText(account.operations.switch.ownerOnly)).toBeTruthy();
    cleanup();
    vi.mocked(readModeHistory).mockClear();
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    await screen.findByText(/Hola, /);
    expect(screen.queryByText(account.operations.title)).toBeNull();
    expect(readModeHistory).not.toHaveBeenCalled();
  });

  it('opens /tiendas/ under Administración with locations:manage, and its orders instead without it (FC 131)', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/tiendas/');
    api.me.mockResolvedValue(
      ok({ ...ADMIN, permissions: ['account:self', 'locations:manage'] })
    );
    renderApp();
    await screen.findByText(account.locations.intro, {}, LAZY_CONSOLE);
    expect(
      screen
        .getByText(account.adminHub.cards.locations.name, { selector: 'li' })
        .getAttribute('aria-current')
    ).toBe('page');
    expect(screen.getByText(account.dashboard.admin)).toBeTruthy();
    cleanup();
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    await screen.findByText(/Hola, /);
    expect(screen.queryByText(account.locations.intro)).toBeNull();
  });

  it.each([
    ['sandbox', true],
    ['live', false],
  ] as const)(
    'shows the «Modo de pruebas» badge to orders:read when the API runs %s: %s (FC 099 T2.2)',
    async (mode, shown) => {
      api.me.mockResolvedValue(
        ok({ ...ADMIN, permissions: ['account:self', 'orders:read'] })
      );
      vi.mocked(readPaymentsHealth).mockResolvedValue(
        ok({
          status: 'ok',
          mode,
          processors: { stripe: 'ok', mercadoPago: 'ok' },
        })
      );
      renderApp();
      await screen.findByText(/Hola, /);
      await waitFor(() => expect(readPaymentsHealth).toHaveBeenCalledTimes(1));
      if (shown) {
        expect(
          await screen.findByText(account.sandboxBadge.label)
        ).toBeTruthy();
        expect(screen.getByText(account.sandboxBadge.hint)).toBeTruthy();
      } else {
        await waitFor(() =>
          expect(screen.queryByText(account.sandboxBadge.label)).toBeNull()
        );
      }
    }
  );

  it('never asks the payments health of an account without orders:read (FC 099 T2.2)', async () => {
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    await screen.findByText(/Hola, /);
    expect(readPaymentsHealth).not.toHaveBeenCalled();
    expect(screen.queryByText(account.sandboxBadge.label)).toBeNull();
  });

  it('forgets the badge when the account leaves before the health answers', async () => {
    type Health = Awaited<ReturnType<typeof readPaymentsHealth>>;
    const answers: ((value: Health) => void)[] = [];
    vi.mocked(readPaymentsHealth).mockReturnValue(
      new Promise<Health>((resolve) => {
        answers.push(resolve);
      })
    );
    api.me.mockResolvedValue(
      ok({ ...ADMIN, permissions: ['account:self', 'orders:read'] })
    );
    const view = renderApp();
    await screen.findByText(/Hola, /);
    view.unmount();
    for (const answer of answers) {
      answer(
        ok({
          status: 'ok',
          mode: 'sandbox',
          processors: { stripe: 'ok', mercadoPago: 'ok' },
        })
      );
    }
    await Promise.resolve();
    expect(screen.queryByText(account.sandboxBadge.label)).toBeNull();
  });

  it('shows an account without the permission its orders instead', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/envios/');
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    await screen.findByText(/Hola, /);
    expect(screen.queryByText(account.shipping.strategyTitle)).toBeNull();
    expect(readShippingAdmin).not.toHaveBeenCalled();
  });
});

describe('returns in the area (FC 073)', () => {
  const OPERATOR = {
    ...BUYER,
    fullName: 'Rita Operadora',
    roles: ['staff_orders'],
    permissions: ['account:self', 'returns:view', 'returns:prepare'],
  };

  it('opens /devoluciones/ under Administración for an account with returns:view', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/devoluciones/');
    api.me.mockResolvedValue(ok(OPERATOR));
    vi.mocked(listReturns).mockResolvedValue({
      ok: true,
      data: { items: [], nextCursor: null, hasMore: false, limit: 50 },
    });
    renderApp();
    await screen.findByText(account.returns.empty);
    expect(
      screen
        .getByText(account.adminHub.cards.returns.name, { selector: 'li' })
        .getAttribute('aria-current')
    ).toBe('page');
    expect(listReturns).toHaveBeenCalledWith({
      status: undefined,
      cursor: undefined,
      q: '',
      lang: 'es-MX',
    });
  });

  it('shows an account without the permission its orders instead', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/devoluciones/');
    api.me.mockResolvedValue(ok(BUYER));
    vi.mocked(listReturns).mockClear();
    renderApp();
    await screen.findByText(/Hola, /);
    expect(screen.queryByText(account.returns.title)).toBeNull();
    expect(listReturns).not.toHaveBeenCalled();
  });

  it('offers the buyer «Solicitar devolución» on a delivered order, and re-reads it once sent', async () => {
    globalThis.history.replaceState(null, '', `/cuenta/${ORDER}/`);
    api.me.mockResolvedValue(ok(BUYER));
    const delivered: OrderDetail = {
      ...DETAIL,
      status: 'PAID',
      fulfillment: 'DELIVERED',
      deliveredAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    };
    api.readOrder.mockResolvedValue(ok(delivered));
    vi.mocked(requestReturn).mockResolvedValue({
      ok: true,
      data: {
        id: 1,
        orderNumber: ORDER,
        status: 'REQUESTED',
        reason: 'DEFECT',
        comment: null,
        items: [{ sku: 'PACK', quantity: 1 }],
        refundMxnCents: null,
        restock: null,
        createdAt: '2026-11-25T18:00:00.000Z',
        preparedAt: null,
        confirmedAt: null,
        counter: false,
      },
    });
    renderApp();
    fireEvent.click(
      await screen.findByRole('button', { name: account.returnRequest.open })
    );
    fireEvent.change(screen.getByLabelText(/Piezas de PACK/), {
      target: { value: '1' },
    });
    fireEvent.change(screen.getByLabelText(account.returnRequest.reasonLabel), {
      target: { value: 'DEFECT' },
    });
    fireEvent.submit(
      screen.getByRole('form', { name: account.returnRequest.title })
    );
    await screen.findByText(
      fill(account.returnRequest.sent, { number: ORDER })
    );
    await waitFor(() => expect(api.readOrder).toHaveBeenCalledTimes(2));
  });

  it('never offers the return in the panel, even for a delivered order', async () => {
    globalThis.history.replaceState(null, '', `/cuenta/panel/${ORDER}/`);
    api.me.mockResolvedValue(ok(STAFF));
    api.readOrder.mockResolvedValue(
      ok({
        ...DETAIL,
        status: 'PAID',
        fulfillment: 'DELIVERED',
        deliveredAt: new Date().toISOString(),
      })
    );
    renderApp();
    await screen.findByRole('heading', { name: account.orders.lines });
    expect(
      screen.queryByRole('button', { name: account.returnRequest.open })
    ).toBeNull();
  });
});

describe('point of sale in the area (FC 076 F4)', () => {
  it('opens /pos/ under Administración for a counter account, and shows others their orders', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/pos/');
    api.me.mockResolvedValue(
      ok({
        ...BUYER,
        roles: ['staff_orders'],
        permissions: ['account:self', 'pos:sell', 'pos:shift'],
      })
    );
    vi.mocked(readShift).mockResolvedValue({ ok: true, data: { shift: null } });
    renderApp();
    await screen.findByRole('form', { name: account.pos.openTitle });
    expect(
      screen
        .getByText(account.adminHub.cards.pos.name, { selector: 'li' })
        .getAttribute('aria-current')
    ).toBe('page');
    cleanup();
    api.me.mockResolvedValue(ok(BUYER));
    vi.mocked(readShift).mockClear();
    renderApp();
    await screen.findByText(/Hola, /);
    expect(readShift).not.toHaveBeenCalled();
  });

  it('gives each permission its own part, and never asks for the till without «pos:shift» (FC 146 T2.2)', async () => {
    const as = (permission: string) =>
      api.me.mockResolvedValue(
        ok({
          ...BUYER,
          roles: ['staff_orders'],
          permissions: ['account:self', permission],
        })
      );
    globalThis.history.replaceState(null, '', '/cuenta/pos/');
    vi.mocked(readShift).mockClear();
    as('pos:sell');
    renderApp();
    await screen.findByRole('form', { name: account.pos.searchTitle });
    expect(readShift).not.toHaveBeenCalled();
    cleanup();
    as('pos:shift');
    vi.mocked(readShift).mockResolvedValue({
      ok: true,
      data: {
        shift: {
          id: 4,
          cashierUserId: 'u',
          openedAt: '2026-11-27T18:00:00.000Z',
          openingCashMxnCents: 50000,
        },
      },
    });
    renderApp();
    await screen.findByRole('tab', { name: account.pos.tabs.cash });
    expect(
      screen.queryByRole('tab', { name: account.pos.tabs.sell })
    ).toBeNull();
  });
});

describe('privacy in the area (FC 080 F3)', () => {
  it('goes from the data of the account to «Privacidad» without reloading', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/datos/');
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    fireEvent.click(
      await screen.findByRole('link', { name: account.privacy.title })
    );
    expect(globalThis.location.pathname).toBe('/cuenta/privacidad/');
    await screen.findByRole('region', { name: account.privacy.copy.title });
    expect(
      screen
        .getByText(account.dashboard.privacy, { selector: 'li' })
        .getAttribute('aria-current')
    ).toBe('page');
  });
});

describe('security in the area (FC 079 F3)', () => {
  it('goes from the data of the account to «Seguridad» without reloading', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/datos/');
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    fireEvent.click(
      await screen.findByRole('link', { name: account.security.title })
    );
    expect(globalThis.location.pathname).toBe('/cuenta/seguridad/');
    await screen.findByRole('region', {
      name: account.security.password.title,
    });
    expect(
      screen
        .getByText(account.dashboard.security, { selector: 'li' })
        .getAttribute('aria-current')
    ).toBe('page');
  });
});

describe('account area · where a change of view leaves the page (FC 103 T1.1)', () => {
  it('opens a view at the top with the focus on its heading, keeping where the page was left', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/datos/');
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    const link = await screen.findByRole('link', {
      name: account.fiscal.title,
    });
    vi.stubGlobal('scrollY', 640);
    const kept = vi.spyOn(globalThis.history, 'replaceState');
    fireEvent.click(link);
    expect(kept).toHaveBeenCalledWith(
      expect.objectContaining({ yekoraScrollY: 640 }),
      ''
    );
    await waitFor(() =>
      expect(globalThis.scrollTo).toHaveBeenLastCalledWith({
        top: 0,
        behavior: 'auto',
      })
    );
    expect(['H1', 'H2']).toContain(globalThis.document.activeElement?.tagName);
    kept.mockRestore();
  });

  it('brings back, on Back, the position the entry kept, and opens at the top when it kept none', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/datos/');
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    await screen.findByRole('link', { name: account.fiscal.title });
    // The area reads the state of the entry the browser restored: here, as a browser would leave it.
    globalThis.history.replaceState({ yekoraScrollY: 480 }, '');
    act(() => {
      globalThis.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() =>
      expect(globalThis.scrollTo).toHaveBeenLastCalledWith({
        top: 480,
        behavior: 'auto',
      })
    );
    globalThis.history.replaceState(null, '');
    act(() => {
      globalThis.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() =>
      expect(globalThis.scrollTo).toHaveBeenLastCalledWith({
        top: 0,
        behavior: 'auto',
      })
    );
  });

  it('gives the browser back its own restoration when the area goes', () => {
    globalThis.history.scrollRestoration = 'auto';
    const view = renderApp();
    expect(globalThis.history.scrollRestoration).toBe('manual');
    view.unmount();
    expect(globalThis.history.scrollRestoration).toBe('auto');
  });
});

describe('invoicing in the area (FC 077 F4)', () => {
  it('goes from the data of the account to «Datos para factura» without reloading', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/datos/');
    api.me.mockResolvedValue(ok(BUYER));
    renderApp();
    fireEvent.click(
      await screen.findByRole('link', { name: account.fiscal.title })
    );
    expect(globalThis.location.pathname).toBe('/cuenta/datos-fiscales/');
    await screen.findByRole('form', { name: account.fiscal.title });
  });

  it('opens /facturacion/ under Administración for whoever may read the requests', async () => {
    globalThis.history.replaceState(null, '', '/cuenta/facturacion/');
    api.me.mockResolvedValue(
      ok({
        ...BUYER,
        roles: ['owner'],
        permissions: [
          'account:self',
          'invoices:read',
          'invoices:upload',
          'invoices:request',
        ],
      })
    );
    renderApp();
    await screen.findByText(account.invoicing.empty);
    expect(
      screen
        .getByText(account.adminHub.cards.invoices.name, { selector: 'li' })
        .getAttribute('aria-current')
    ).toBe('page');
    expect(
      screen.getByRole('button', { name: account.invoicing.askForBuyer })
    ).toBeTruthy();
  });
});

describe('account area · a session that ends (FC 101 F1, T1.2, T2.3)', () => {
  const KEY = 'yekora_session_first_name_v1';

  /** A request of a console that meets the API saying the session is gone. */
  const expireRequest = () =>
    sessionRequest(
      async () =>
        Response.json(
          { detail: 'SESSION_INVALID_OR_EXPIRED' },
          { status: 401 }
        ),
      '/v1/account/addresses',
      { method: 'GET', headers: {} },
      1_000,
      z.object({}),
      () => 'SESSION_INVALID_OR_EXPIRED'
    );
  const expire = () =>
    act(async () => {
      await expireRequest();
    });

  /** Signs Ana in on «Datos y domicilios». */
  async function insideData() {
    api.me.mockResolvedValue(ok(BUYER));
    data.list.mockResolvedValue(ok({ items: [], max: 5 }));
    globalThis.history.replaceState(null, '', '/cuenta/datos/');
    renderApp();
    await screen.findByRole('form', { name: account.data.profile.title });
  }

  /** Moves the clock past the minute a confirmed session is trusted. */
  const aMinuteLater = () => {
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 61_000);
  };

  /** The tab comes back into view, or only changes while still hidden. */
  const backToTab = (state: 'visible' | 'hidden' = 'visible') =>
    act(async () => {
      Object.defineProperty(globalThis.document, 'visibilityState', {
        configurable: true,
        value: state,
      });
      globalThis.document.dispatchEvent(new Event('visibilitychange'));
    });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    Reflect.deleteProperty(globalThis.document, 'visibilityState');
  });

  it('SESSION_EVICTED_WITH_NOTICE · puts out a person whose session ended inside a console', async () => {
    await insideData();
    expect(localStorage.getItem(KEY)).toBe('Ana');
    await expire();
    expect(screen.getByRole('alert').textContent).toBe(
      account.sessionExpired.notice
    );
    expect(globalThis.location.pathname).toBe('/cuenta/');
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(
      screen.queryByRole('form', { name: account.data.profile.title })
    ).toBeNull();
    expect(
      screen.getByRole('heading', { name: account.signIn.title })
    ).toBeTruthy();
    // Back never brings the inside page again without a session.
    globalThis.history.pushState(null, '', '/cuenta/datos/');
    act(() => {
      globalThis.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(globalThis.location.pathname).toBe('/cuenta/');
    press(account.sessionExpired.dismiss);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('SIGNIN_QUIET_REDIRECT · clears a session left by an earlier visit in silence, out of the inside page', async () => {
    localStorage.setItem(KEY, 'Ana');
    globalThis.history.replaceState(null, '', '/cuenta/datos/');
    renderApp();
    await waitFor(() => expect(globalThis.location.pathname).toBe('/cuenta/'));
    expect(localStorage.getItem(KEY)).toBeNull();
    // A refusal met before any session was confirmed says nothing either.
    await expire();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      screen.getByRole('heading', { name: account.signIn.title })
    ).toBeTruthy();
  });

  it('SESSION_KEEP_CURRENT · asks again after a minute away, and keeps the session on any other refusal', async () => {
    await insideData();
    // «Datos y domicilios» asks who is signed in for the header too; count from here.
    await waitFor(() => expect(api.me).toHaveBeenCalledTimes(2));
    await backToTab();
    expect(api.me).toHaveBeenCalledTimes(2);
    aMinuteLater();
    await backToTab('hidden');
    expect(api.me).toHaveBeenCalledTimes(2);
    api.me.mockResolvedValueOnce(no('offline'));
    await backToTab();
    expect(api.me).toHaveBeenCalledTimes(3);
    expect(
      screen.getByRole('form', { name: account.data.profile.title })
    ).toBeTruthy();
    api.me.mockResolvedValueOnce(ok(BUYER));
    await backToTab();
    expect(api.me).toHaveBeenCalledTimes(4);
    // Confirmed again: within the minute nothing is asked.
    await backToTab();
    expect(api.me).toHaveBeenCalledTimes(4);
  });

  it('drops a reading of the badge that answers after the person was put out', async () => {
    const late =
      Promise.withResolvers<Awaited<ReturnType<typeof readPaymentsHealth>>>();
    vi.mocked(readPaymentsHealth).mockReturnValueOnce(late.promise);
    api.me.mockResolvedValue(ok(STAFF));
    renderApp();
    await screen.findByText('Hola, Luis Staff');
    await expire();
    await act(async () => {
      late.resolve(ok({ mode: 'sandbox' } as never));
    });
    expect(screen.queryByText(account.sandboxBadge.label)).toBeNull();
  });

  it('asks nothing when the tab comes back without a session', async () => {
    renderApp();
    await screen.findByRole('heading', { name: account.signIn.title });
    const asked = api.me.mock.calls.length;
    aMinuteLater();
    await backToTab();
    expect(api.me).toHaveBeenCalledTimes(asked);
  });

  it('puts the person out when the session ended while the tab was away', async () => {
    await insideData();
    aMinuteLater();
    api.me.mockImplementationOnce(async () => {
      await expireRequest();
      return no('SESSION_INVALID_OR_EXPIRED');
    });
    await backToTab();
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        account.sessionExpired.notice
      )
    );
  });

  it('keeps the session when asking again after a change fails for another reason', async () => {
    await insideData();
    data.profile.mockResolvedValue(ok({ fullName: 'Ana P. Flores' }));
    api.me.mockResolvedValue(no('offline'));
    const form = screen.getByRole('form', { name: account.data.profile.title });
    fireEvent.change(within(form).getByLabelText(account.data.profile.phone), {
      target: { value: '4929421780' },
    });
    const before = api.me.mock.calls.length;
    fireEvent.submit(form);
    expect(
      await screen.findByText(
        account.data.profile.saved.replace('{name}', BUYER.fullName)
      )
    ).toBeTruthy();
    await waitFor(() =>
      expect(api.me.mock.calls.length).toBeGreaterThan(before)
    );
    expect(screen.getByText('Hola, Ana Flores')).toBeTruthy();
  });
});
