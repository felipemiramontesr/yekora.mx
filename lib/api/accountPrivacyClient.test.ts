/**
 * FC 080 F2 evidence: each call of the privacy client goes to its route with the session cookie,
 * and a refusal is named by its code, or by what is still open of the account (T2.7).
 */
import { describe, expect, it, vi } from 'vitest';
import {
  cancelAccount,
  downloadData,
  readPreferences,
  savePreferences,
} from './accountPrivacyClient';

const answering = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

const sent = (mock: ReturnType<typeof answering>) => {
  const [url, init] = mock.mock.calls[0] as unknown as [string, RequestInit];
  return {
    path: url.replace(/^https?:\/\/[^/]+/, ''),
    method: init.method,
    credentials: init.credentials,
    headers: init.headers as Record<string, string>,
    body: init.body as string | undefined,
  };
};

const PREFERENCES = { marketingOptIn: false, consentedAt: null };
const COPY = {
  generatedAt: '2026-11-28T18:00:00.000Z',
  profile: { email: 'ana@example.test' },
  addresses: [],
  preferences: PREFERENCES,
  fiscal: null,
  orders: [{ orderNumber: 'YEK-2026-AB12CD34' }],
  returns: [],
  invoices: [],
  crmNotes: [],
  wishlist: [],
  stockAlerts: [],
  reviews: [],
  security: {
    twoFactorEnabled: false,
    openSessions: 1,
    rememberedDevices: 0,
  },
};
const CANCEL = {
  currentPassword: 'a',
  confirmationPhrase: 'ELIMINAR MI CUENTA',
};
const CANCELLED = {
  success: true,
  message: 'ACCOUNT_CANCELLED_SUCCESSFULLY',
};

type Call = (f: typeof fetch) => Promise<{ ok: boolean; data?: unknown }>;

describe('the privacy client (FC 080 F2)', () => {
  it.each<[string, Call, unknown, string, string, object | null]>([
    ['asks for the copy', (f) => downloadData(f), COPY, 'export', 'GET', null],
    [
      'reads the consent',
      (f) => readPreferences(f),
      PREFERENCES,
      'preferences',
      'GET',
      null,
    ],
    [
      'answers it',
      (f) => savePreferences(true, f),
      { ...PREFERENCES, success: true },
      'preferences',
      'PATCH',
      { marketingOptIn: true },
    ],
    [
      'cancels the account',
      (f) => cancelAccount(CANCEL, f),
      CANCELLED,
      'cancel-account',
      'POST',
      CANCEL,
    ],
  ])('%s', async (_name, run, answer, path, method, body) => {
    const mock = answering(200, answer);
    expect(await run(mock)).toEqual({ ok: true, data: answer });
    const request = sent(mock);
    expect(request.path).toBe(`/v1/account/privacy/${path}`);
    expect(request.method).toBe(method);
    expect(request.credentials).toBe('include');
    expect(request.body).toBe(body ? JSON.stringify(body) : undefined);
    expect('Content-Type' in request.headers).toBe(body !== null);
  });

  const OPEN = {
    hasActiveOrders: true,
    hasOpenReturns: false,
    hasPendingInvoices: true,
  };

  it.each([
    [400, { detail: 'INVALID_CURRENT_PASSWORD' }, 'INVALID_CURRENT_PASSWORD'],
    [
      429,
      { detail: 'EXPORT_RATE_LIMIT_EXCEEDED' },
      'EXPORT_RATE_LIMIT_EXCEEDED',
    ],
    [429, {}, 'rate_limited'],
    [500, { detail: 'SOMETHING_NEW' }, 'unknown'],
    [400, { detail: 'PENDING_OPERATIONS_ACTIVE', ...OPEN }, { pending: OPEN }],
    [400, { detail: 'PENDING_OPERATIONS_ACTIVE' }, 'unknown'],
  ])('names a %i refusal: %j', async (status, body, reason) => {
    expect(await cancelAccount(CANCEL, answering(status, body))).toEqual({
      ok: false,
      reason,
    });
  });

  it('uses the browser’s own fetch when none is given', async () => {
    const mock = answering(200, PREFERENCES);
    vi.stubGlobal('fetch', mock);
    await Promise.all([
      downloadData(),
      readPreferences(),
      savePreferences(false),
      cancelAccount(CANCEL),
    ]);
    expect(mock).toHaveBeenCalledTimes(4);
    vi.unstubAllGlobals();
  });
});
