/**
 * FC 028 F1 evidence of the outbox dispatcher (T1.3 S, ADR 0013): it claims before sending, so
 * a message never leaves twice; it paces a run; a failure waits with capped backoff and ends
 * FAILED after its retries; a full batch or a kick during a run starts another run; the sweep
 * runs at start and on its timer. The SMTP transport is nodemailer, mocked here.
 */
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import { encryptTotpSecret } from './authCrypto';
import { readStockAlertToken, readUnsubscribeToken } from './campaignTokens';
import { encryptPii } from './checkoutCrypto';
import type { Db, Transactional } from './db';
import {
  MAIL_KINDS,
  MAIL_LOCALES,
  type MailKind,
  renderSample,
} from './mailSamples';

/** The address of every sample: a reserved domain that never receives mail (RFC 2606). */
const SAMPLE_RECIPIENT = 'ana.lopez@example.test';
import { assertMultipart } from './emailTemplate';
import type { MailEvent } from './outbox';
import { createOutboxDispatcher, smtpSender } from './outboxDispatcher';

const { sendMail, createTransport } = vi.hoisted(() => {
  const send = vi.fn(async () => ({}));
  return {
    sendMail: send,
    createTransport: vi.fn(() => ({ sendMail: send })),
  };
});
vi.mock('nodemailer', () => ({ default: { createTransport } }));

const NOW = new Date('2026-11-03T18:00:00Z');
const KEY = Buffer.alloc(32, 4);
const PII_KEY = Buffer.alloc(32, 9);
const USER = 'u0000000-0000-4000-8000-000000000001';

/** A queued row as the dispatcher selects it. */
const row = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  event_type: 'TOTP_ENABLED',
  payload: JSON.stringify({ userId: USER }),
  retry_count: 0,
  max_retries: 5,
  ...over,
});

/** A database that serves `due` once per run and records every statement. */
function outboxDb(
  runs: ReturnType<typeof row>[][],
  { claim = 1, users = true, locale = 'es-MX' as string | null } = {}
) {
  const sql: { text: string; params: readonly unknown[] }[] = [];
  const queue = [...runs];
  const db = {
    async query(text: string, params: readonly unknown[] = []) {
      sql.push({ text, params });
      if (text.startsWith('SELECT id, event_type')) return queue.shift() ?? [];
      if (text.startsWith('SELECT email FROM users'))
        return users ? [{ email: 'ana@example.test' }] : [];
      if (text.startsWith('SELECT preferred_locale FROM users'))
        return users && locale !== null ? [{ preferred_locale: locale }] : [];
      if (text.startsWith("UPDATE outbox_events SET status = 'PROCESSING'"))
        return { affectedRows: claim };
      return [];
    },
  } as unknown as Db & Transactional;
  const updates = (start: string) =>
    sql
      .filter(({ text }) => text.startsWith(start))
      .map(({ params }) => params);
  return { db, sql, updates };
}

/** What the recording sender receives. */
type Message = { to: string; subject: string; text: string; html?: string };

const log = { error: vi.fn(), warn: vi.fn() };

function dispatcher(
  db: Db & Transactional,
  send = vi.fn<(message: Message) => Promise<void>>(async () => undefined)
) {
  const wait = vi.fn(async () => undefined);
  const outbox = createOutboxDispatcher({
    db,
    totpKey: KEY,
    authSecret: KEY,
    apiUrl: 'https://apiv1.yekora.mx',
    piiKey: PII_KEY,
    siteUrl: 'https://yekora.mx',
    send,
    now: () => NOW,
    log,
    wait,
  });
  return { outbox, send, wait };
}

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('outbox dispatcher (FC 028 T1.3 S)', () => {
  it('frees expired claims, claims each due message, sends it and marks it SENT', async () => {
    const challengeId = 'c0000000-0000-4000-8000-000000000009';
    const { db, sql, updates } = outboxDb([
      [
        row(1, {
          event_type: 'SIGN_IN_CODE',
          payload: JSON.stringify({
            userId: USER,
            challengeId,
            code: encryptTotpSecret(KEY, challengeId, Buffer.from('482913')),
          }),
        }),
        row(2),
      ],
    ]);
    const { outbox, send, wait } = dispatcher(db);
    outbox.kick();
    await outbox.drain();
    // Housekeeping first (migration 005), then expired claims go back to the queue.
    expect(sql.slice(0, 2)).toEqual([
      {
        text: 'DELETE FROM auth_challenge_nonces WHERE expires_at < ?',
        params: [NOW],
      },
      {
        text: "UPDATE outbox_events SET status = 'PENDING' WHERE status = 'PROCESSING' AND next_retry_at < ?",
        params: [NOW],
      },
    ]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][0]).toMatchObject({
      to: 'ana@example.test',
      subject: 'Tu código de acceso a YĒKORA',
    });
    expect(send.mock.calls[0][0].text).toContain('482913');
    // Paced: one pause between the two messages, none before the first.
    expect(wait).toHaveBeenCalledTimes(1);
    expect(wait).toHaveBeenCalledWith(1000);
    expect(updates("UPDATE outbox_events SET status = 'PROCESSING'")).toEqual([
      [new Date(NOW.getTime() + 5 * 60_000), 1],
      [new Date(NOW.getTime() + 5 * 60_000), 2],
    ]);
    expect(updates("UPDATE outbox_events SET status = 'SENT'")).toEqual([
      [NOW, 1],
      [NOW, 2],
    ]);
  });

  it('never sends a message another run claimed first', async () => {
    const { db, updates } = outboxDb([[row(1)]], { claim: 0 });
    const { outbox, send } = dispatcher(db);
    outbox.kick();
    await outbox.drain();
    expect(send).not.toHaveBeenCalled();
    expect(updates("UPDATE outbox_events SET status = 'SENT'")).toEqual([]);
  });

  it('retries a failed send with capped backoff, and marks it FAILED after its retries', async () => {
    const { db, updates } = outboxDb([[row(1), row(2, { retry_count: 4 })]]);
    const failing = vi.fn(async () => {
      throw new Error('421 too many messages');
    });
    const { outbox } = dispatcher(db, failing);
    outbox.kick();
    await outbox.drain();
    expect(updates('UPDATE outbox_events SET status = ?')).toEqual([
      [
        'PENDING',
        1,
        new Date(NOW.getTime() + 30_000),
        '421 too many messages',
        1,
      ],
      [
        'FAILED',
        5,
        new Date(NOW.getTime() + 480_000),
        '421 too many messages',
        2,
      ],
    ]);
    expect(log.error).toHaveBeenCalledWith(
      { outboxId: 2, attempts: 5 },
      'outbox send failed'
    );
  });

  it('counts a recipient that no longer exists, or a thrown non-error, as a failed send', async () => {
    const { db, updates } = outboxDb([[row(1)]], { users: false });
    const { outbox } = dispatcher(db);
    outbox.kick();
    await outbox.drain();
    expect(updates('UPDATE outbox_events SET status = ?')[0][0]).toBe(
      'PENDING'
    );
    const second = outboxDb([[row(2)]]);
    const { outbox: other } = dispatcher(
      second.db,
      vi.fn(async () => Promise.reject('socket closed'))
    );
    other.kick();
    await other.drain();
    expect(second.updates('UPDATE outbox_events SET status = ?')[0][3]).toBe(
      'socket closed'
    );
  });

  it('runs again after a full batch, and once more when kicked during a run', async () => {
    const full = Array.from({ length: 10 }, (_, i) => row(i + 1));
    const { db, sql } = outboxDb([full, [], []]);
    const { outbox } = dispatcher(db);
    outbox.kick();
    outbox.kick();
    await outbox.drain();
    const selects = sql.filter(({ text }) => text.startsWith('SELECT id'));
    expect(selects).toHaveLength(2);
    expect(selects[0].params).toEqual([NOW, 10]);
  });

  it('logs a run that fails and keeps the dispatcher usable', async () => {
    const db = {
      query: vi.fn(async () => {
        throw new Error('database gone');
      }),
    } as unknown as Db & Transactional;
    const { outbox } = dispatcher(db);
    outbox.kick();
    await outbox.drain();
    expect(log.error).toHaveBeenCalledWith(
      { err: expect.any(Error) },
      'outbox run failed'
    );
  });

  it('sweeps at start and every minute until stopped', async () => {
    vi.useFakeTimers();
    const { db, sql } = outboxDb([]);
    const { outbox } = dispatcher(db);
    outbox.start();
    await outbox.drain();
    await vi.advanceTimersByTimeAsync(60_000);
    await outbox.drain();
    outbox.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    const selects = sql.filter(({ text }) => text.startsWith('SELECT id'));
    expect(selects).toHaveLength(2);
  });

  it('waits between messages with a real timer when no pause is injected', async () => {
    vi.useFakeTimers();
    const { db } = outboxDb([[row(1), row(2)]]);
    const send = vi.fn(async () => undefined);
    const outbox = createOutboxDispatcher({
      db,
      totpKey: KEY,
      authSecret: KEY,
      apiUrl: 'https://apiv1.yekora.mx',
      piiKey: null,
      siteUrl: 'https://yekora.mx',
      send,
      now: () => NOW,
      log,
    });
    outbox.kick();
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    await outbox.drain();
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe('SMTP sender (nodemailer)', () => {
  const mail = {
    host: 'smtp.hostinger.com',
    port: 465,
    user: 'no-reply@yekora.mx',
    password: 'mailbox password',
    from: 'YĒKORA <no-reply@yekora.mx>',
  };

  it('uses implicit TLS on 465 and sends from MAIL_FROM', async () => {
    const send = smtpSender(mail);
    await send({ to: 'ana@example.test', subject: 'S', text: 'T' });
    expect(createTransport).toHaveBeenCalledWith({
      host: 'smtp.hostinger.com',
      port: 465,
      secure: true,
      auth: { user: 'no-reply@yekora.mx', pass: 'mailbox password' },
    });
    expect(sendMail).toHaveBeenCalledWith({
      from: 'YĒKORA <no-reply@yekora.mx>',
      to: 'ana@example.test',
      subject: 'S',
      text: 'T',
    });
  });

  it('uses STARTTLS on another port', () => {
    smtpSender({ ...mail, port: 587 });
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ port: 587, secure: false })
    );
  });

  it('is what the app sends with when no sender is injected, and stops with it', async () => {
    const db: Db & Transactional = {
      query: async <Row>() => [] as Row[],
      ping: async () => undefined,
      transaction(work) {
        return work(this);
      },
      close: async () => undefined,
    };
    const app = await buildApp({
      config: loadConfig({
        DB_HOST: '127.0.0.1',
        DB_USER: 'root',
        DB_NAME: 'yekora_dev',
        AUTH_SECRET: KEY.toString('base64'),
        TOTP_ENCRYPTION_KEY: KEY.toString('base64'),
        SMTP_HOST: 'smtp.hostinger.com',
        SMTP_PORT: '465',
        SMTP_USER: 'no-reply@yekora.mx',
        SMTP_PASSWORD: 'mailbox password',
        MAIL_FROM: 'YĒKORA <no-reply@yekora.mx>',
      }),
      db,
      rate: async () => null,
      logger: false,
    });
    await app.ready();
    await app.close();
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'smtp.hostinger.com', secure: true })
    );
  }, 30_000);
});

describe('the branded, single-language mail of the identity events (FC 065 T1.1, T2.2, T2.3, T2.4)', () => {
  const challengeId = 'c0000000-0000-4000-8000-000000000009';
  const events = (locale?: string) => [
    row(1, {
      event_type: 'SIGN_IN_CODE',
      payload: JSON.stringify({
        userId: USER,
        challengeId,
        code: encryptTotpSecret(KEY, challengeId, Buffer.from('482913')),
        locale,
      }),
    }),
    row(2, {
      event_type: 'PASSWORD_RESET',
      payload: JSON.stringify({
        userId: USER,
        token: encryptTotpSecret(KEY, USER, Buffer.from('a'.repeat(64))),
        locale,
      }),
    }),
    row(3, {
      event_type: 'PASSWORD_CHANGED',
      payload: JSON.stringify({ userId: USER, locale }),
    }),
    row(4, {
      event_type: 'TOTP_ENABLED',
      payload: JSON.stringify({ userId: USER, locale }),
    }),
  ];

  async function sentFor(locale?: string) {
    const { db } = outboxDb([events(locale)]);
    const { outbox, send } = dispatcher(db);
    outbox.kick();
    await outbox.drain();
    return send.mock.calls.map(([message]) => message);
  }

  it('hands the transport the text and the HTML of every event, both non-empty, with the same facts (T2.3)', async () => {
    const [code, reset, changed, totp] = await sentFor();
    for (const message of [code, reset, changed, totp]) {
      expect(message.to).toBe('ana@example.test');
      expect(message.subject.length).toBeGreaterThan(0);
      expect(message.text.trim().length).toBeGreaterThan(0);
      expect(message.html?.trim().length).toBeGreaterThan(0);
      expect(message.html).toContain('https://yekora.mx/brand/email/logo.png');
      expect(message.html).toContain('https://yekora.mx/privacidad/');
      expect(message.text).toContain('https://yekora.mx/privacidad/');
      expect(message.html).not.toContain('<script');
    }
    expect(code.text).toContain('482913');
    expect(code.html).toContain('482913');
    const link = `https://yekora.mx/cuenta/?action=reset-password&token=${'a'.repeat(64)}`;
    expect(reset.text).toContain(link);
    expect(reset.html).toContain(link.replace('&', '&amp;'));
    expect(changed.text).toContain('contacto@yekora.mx');
    expect(totp.text).toContain('autenticación');
  });

  it('writes every event without a language in Mexican Spanish only (T1.1)', async () => {
    for (const message of await sentFor()) {
      expect(message.html).toContain('<html lang="es-MX">');
      expect(message.text).not.toMatch(
        /\b(your|expires|right away|sign-in)\b/i
      );
    }
    for (const message of await sentFor('fr')) {
      expect(message.html).toContain('<html lang="es-MX">');
    }
  });

  it('writes an event that asks for English in English only, with the English link and privacy page (T1.1, T2.2)', async () => {
    const [code, reset, changed, totp] = await sentFor('en');
    for (const message of [code, reset, changed, totp]) {
      expect(message.html).toContain('<html lang="en">');
      expect(message.html).toContain('https://yekora.mx/en/privacy/');
      expect(message.text).not.toMatch(/\b(tu|contraseña|vence|cuenta)\b/i);
    }
    expect(code.subject).toBe('Your YĒKORA sign-in code');
    expect(reset.text).toContain(
      `https://yekora.mx/en/account/?action=reset-password&token=${'a'.repeat(64)}`
    );
    expect(reset.text).not.toContain('/cuenta/');
    expect(changed.subject).toBe('You changed your YĒKORA password');
    expect(totp.subject).toBe('You turned on two-step verification on YĒKORA');
  });

  it('keeps the secrets encrypted in the queue and out of the logs: the payload never holds the code or the token (T2.4)', async () => {
    const { db, sql } = outboxDb([events()]);
    const { outbox } = dispatcher(db);
    outbox.kick();
    await outbox.drain();
    const everything =
      JSON.stringify(sql) + JSON.stringify(log.error.mock.calls);
    expect(everything).not.toContain('482913');
    expect(everything).not.toContain('a'.repeat(64));
  });
});

describe('the order mails of the outbox (FC 066 T1.1, T2.2, T2.3, T2.4)', () => {
  const ORDER_NUMBER = 'YEK-2026-AB12CD34';
  const seal = (field: Parameters<typeof encryptPii>[2], value: string) =>
    encryptPii(PII_KEY, ORDER_NUMBER, field, value);
  const ADDRESS = {
    street: 'Av. Barones',
    exteriorNumber: '209',
    interiorNumber: '4B',
    neighborhood: 'Las Américas',
    municipality: 'Guadalupe',
    stateCode: 'ZAC',
    postalCode: '98612',
    references: 'Portón negro',
  };
  const orderRow = (over: Record<string, unknown> = {}) => ({
    order_number: ORDER_NUMBER,
    created_at: new Date('2026-11-21T20:00:00Z'),
    method_es: 'Tarjeta',
    method_en: 'Card',
    items_total_mxn_cents: 185000,
    shipping_total_mxn_cents: 15000,
    items_tax_mxn_cents: 25517,
    shipping_tax_mxn_cents: 2069,
    total_mxn_cents: 200000,
    order_locale: 'es-MX',
    account_locale: null,
    customer_name_enc: seal('customer_name', 'Ana Flores'),
    customer_email_enc: seal('customer_email', 'ana@example.test'),
    shipping_address_enc: seal('shipping_address', JSON.stringify(ADDRESS)),
    ...over,
  });

  /** A database with one order, its lines and its zone; records every statement. */
  function orderDb(
    due: ReturnType<typeof row>[],
    order: ReturnType<typeof orderRow> | null = orderRow(),
    addressOver: Partial<typeof ADDRESS> = {}
  ) {
    const sql: { text: string; params: readonly unknown[] }[] = [];
    const sealed =
      Object.keys(addressOver).length === 0
        ? order
        : order && {
            ...order,
            shipping_address_enc: seal(
              'shipping_address',
              JSON.stringify({ ...ADDRESS, ...addressOver })
            ),
          };
    const runs = [due];
    const db = {
      async query(text: string, params: readonly unknown[] = []) {
        sql.push({ text, params });
        if (text.startsWith('SELECT id, event_type')) return runs.shift() ?? [];
        if (text.startsWith("UPDATE outbox_events SET status = 'PROCESSING'"))
          return { affectedRows: 1 };
        if (text.startsWith('SELECT o.order_number'))
          return sealed ? [sealed] : [];
        if (text.startsWith('SELECT i.sku'))
          return [
            {
              sku: 'TENT',
              quantity: 2,
              unit_price_mxn_cents: 92500,
              line_total_mxn_cents: 185000,
              name_es: 'Tienda 2P',
              name_en: '2P tent',
            },
          ];
        if (text.startsWith('SELECT z.name_es'))
          return [{ name_es: 'Zacatecas', name_en: 'Zacatecas' }];
        return [];
      },
    } as unknown as Db & Transactional;
    return { db, sql };
  }

  const event = (type: string, locale?: string) =>
    row(1, {
      event_type: type,
      payload: JSON.stringify({ orderId: 7, locale }),
    });

  async function sentFor(due: ReturnType<typeof row>[], made = orderDb(due)) {
    const { outbox, send } = dispatcher(made.db);
    outbox.kick();
    await outbox.drain();
    return { send, ...made };
  }

  const shipped = (over: Record<string, unknown> = {}) =>
    orderRow({
      carrier: 'DHL',
      tracking_number: '1234567890',
      tracking_url: 'https://www.dhl.com/track?id=1234567890',
      ...over,
    });

  it('ORDER_REFUNDED tells the buyer the whole payment went back, with a link to the order (FC 069 T2.3)', async () => {
    const { send } = await sentFor([event('ORDER_REFUNDED')]);
    const [message] = send.mock.calls.map(([sent]) => sent);
    expect(message.subject).toBe(`Reembolsamos tu pedido ${ORDER_NUMBER}`);
    expect(message.to).toBe('ana@example.test');
    for (const body of [message.text, message.html ?? '']) {
      expect(body).toContain('reembolsamos el pago completo');
      expect(body).toContain('TENT');
    }
    expect(message.text).toContain(`https://yekora.mx/cuenta/${ORDER_NUMBER}/`);
  });

  it('ORDER_REFUNDED in English, with the English link', async () => {
    const { send } = await sentFor([event('ORDER_REFUNDED', 'en')]);
    const [message] = send.mock.calls.map(([sent]) => sent);
    expect(message.subject).toBe(`We refunded your order ${ORDER_NUMBER}`);
    expect(message.text).toContain('refunded the full payment');
    expect(message.text).toContain(
      `https://yekora.mx/en/account/${ORDER_NUMBER}/`
    );
    expect(message.text).not.toMatch(/Reembolsamos|pedido/);
  });

  it('RETURN_REFUNDED tells the buyer how much of the return went back, with a link to the order (FC 071)', async () => {
    const { send } = await sentFor([
      row(1, {
        event_type: 'RETURN_REFUNDED',
        payload: JSON.stringify({ orderId: 7, refundMxnCents: 45000 }),
      }),
    ]);
    const [message] = send.mock.calls.map(([sent]) => sent);
    expect(message.subject).toBe(
      `Reembolsamos tu devolución del pedido ${ORDER_NUMBER}`
    );
    expect(message.to).toBe('ana@example.test');
    for (const body of [message.text, message.html ?? '']) {
      expect(body).toContain('reembolsamos');
      expect(body).toContain('450.00');
    }
    expect(message.text).toContain(`https://yekora.mx/cuenta/${ORDER_NUMBER}/`);
  });

  it.each([
    ['es-MX', 'Tu comprobante de compra', 'https://yekora.mx/'],
    ['en', 'Your receipt', 'https://yekora.mx/en/'],
  ])(
    'POS_RECEIPT_EMAIL sends the counter receipt in %s, naming the counter instead of an address (FC 076)',
    async (locale, subject, home) => {
      const due = [event('POS_RECEIPT_EMAIL', locale)];
      const { send } = await sentFor(
        due,
        orderDb(due, orderRow(), { counter: 'Mostrador Yekora' } as never)
      );
      const [message] = send.mock.calls.map(([sent]) => sent);
      expect(message.subject).toBe(`${subject} ${ORDER_NUMBER}`);
      expect(message.text).toContain(home);
      expect(message.text).toContain('TENT');
      expect(message.text).toContain('Mostrador Yekora');
    }
  );

  it('RETURN_REFUNDED in English, with the English link and no Spanish', async () => {
    const { send } = await sentFor([
      row(1, {
        event_type: 'RETURN_REFUNDED',
        payload: JSON.stringify({
          orderId: 7,
          refundMxnCents: 45000,
          locale: 'en',
        }),
      }),
    ]);
    const [message] = send.mock.calls.map(([sent]) => sent);
    expect(message.subject).toBe(
      `We refunded your return of order ${ORDER_NUMBER}`
    );
    expect(message.text).toContain('for the return of your order');
    expect(message.text).toContain(
      `https://yekora.mx/en/account/${ORDER_NUMBER}/`
    );
    expect(message.text).not.toMatch(/Reembolsamos|devolución/);
  });

  it('ORDER_PREPARED tells the buyer the order is being prepared, with a link to it (FC 068 T2.4)', async () => {
    const { send } = await sentFor([event('ORDER_PREPARED')]);
    const [message] = send.mock.calls.map(([sent]) => sent);
    expect(message.subject).toBe(
      `Estamos preparando tu pedido ${ORDER_NUMBER}`
    );
    expect(message.to).toBe('ana@example.test');
    for (const body of [message.text, message.html ?? '']) {
      expect(body).toContain('en preparación');
      expect(body).toContain('TENT');
    }
    expect(message.text).toContain(`https://yekora.mx/cuenta/${ORDER_NUMBER}/`);
    // Nothing has shipped: no carrier and no tracking number.
    expect(message.text).not.toContain('Guía de rastreo');
  });

  it('ORDER_SHIPPED in English without a link points the button to the English order page', async () => {
    const made = orderDb(
      [event('ORDER_SHIPPED', 'en')],
      shipped({ tracking_url: null })
    );
    const { send } = await sentFor([], made);
    const [message] = send.mock.calls.map(([sent]) => sent);
    expect(message.text).toContain(
      `Track my shipment: https://yekora.mx/en/account/${ORDER_NUMBER}/`
    );
  });

  it('ORDER_PREPARED in English, with the English link', async () => {
    const { send } = await sentFor([event('ORDER_PREPARED', 'en')]);
    const [message] = send.mock.calls.map(([sent]) => sent);
    expect(message.subject).toBe(`We are preparing your order ${ORDER_NUMBER}`);
    expect(message.text).toContain('is being prepared');
    expect(message.text).toContain(
      `https://yekora.mx/en/account/${ORDER_NUMBER}/`
    );
    expect(message.text).not.toMatch(/Estamos|pedido/);
  });

  it('ORDER_SHIPPED shows the carrier and the tracking number in both bodies and a button to follow the parcel', async () => {
    const made = orderDb([event('ORDER_SHIPPED')], shipped());
    const { send } = await sentFor([], made);
    const [message] = send.mock.calls.map(([sent]) => sent);
    expect(message.subject).toBe(`Tu pedido ${ORDER_NUMBER} va en camino`);
    for (const body of [message.text, message.html ?? '']) {
      expect(body).toContain('DHL');
      expect(body).toContain('1234567890');
      expect(body).toContain('Transportista');
      expect(body).toContain('Guía de rastreo');
    }
    expect(message.text).toContain(
      'Rastrear mi envío: https://www.dhl.com/track?id=1234567890'
    );
    expect(message.html).toContain(
      'href="https://www.dhl.com/track?id=1234567890"'
    );
  });

  it('ORDER_SHIPPED in English, from the preference of the account (FC 067 and FC 068 T2.4)', async () => {
    const made = orderDb([event('ORDER_SHIPPED', 'en')], shipped());
    const { send } = await sentFor([], made);
    const [message] = send.mock.calls.map(([sent]) => sent);
    expect(message.subject).toBe(`Your order ${ORDER_NUMBER} is on its way`);
    expect(message.text).toContain('Carrier: DHL');
    expect(message.text).toContain('Tracking number: 1234567890');
    expect(message.text).toContain(
      'Track my shipment: https://www.dhl.com/track?id=1234567890'
    );
    expect(message.text).not.toMatch(/Transportista|Guía/);
  });

  it('ORDER_SHIPPED without a usable link points the button to the order, and never to a script (T2.3)', async () => {
    for (const link of [null, 'javascript:alert(1)', 'ftp://x.test/a']) {
      const made = orderDb(
        [event('ORDER_SHIPPED')],
        shipped({ tracking_url: link })
      );
      const { send } = await sentFor([], made);
      const [message] = send.mock.calls.map(([sent]) => sent);
      expect(message.text).toContain(
        `Rastrear mi envío: https://yekora.mx/cuenta/${ORDER_NUMBER}/`
      );
      expect(message.html).not.toContain('javascript:');
      expect(message.html).not.toContain('ftp://');
      vi.clearAllMocks();
    }
  });

  it('sends the confirmation to the buyer’s own address, decrypted in memory, with the whole order in both bodies (T2.2, T2.3)', async () => {
    const { send } = await sentFor([event('ORDER_CONFIRMED')]);
    const [message] = send.mock.calls.map(([sent]) => sent);
    expect(message.to).toBe('ana@example.test');
    expect(message.subject).toBe(
      `Confirmamos tu pedido ${ORDER_NUMBER} en YĒKORA`
    );
    for (const body of [message.text, message.html ?? '']) {
      expect(body).toContain('Hola, Ana Flores:');
      expect(body).toContain(ORDER_NUMBER);
      expect(body).toContain('Tienda 2P');
      expect(body).toContain('TENT');
      expect(body).toContain('$1,850.00 MXN');
      expect(body).toContain('$150.00 MXN');
      expect(body).toContain('$2,000.00 MXN');
      expect(body).toContain('$275.86 MXN');
      expect(body).toContain('Tarjeta');
      expect(body).toContain('Av. Barones 209 int. 4B');
      expect(body).toContain('Guadalupe, Zacatecas 98612');
      expect(body).toContain('Portón negro');
    }
    expect(message.html).toContain(`https://yekora.mx/cuenta/${ORDER_NUMBER}/`);
    expect(message.text).toContain(`https://yekora.mx/cuenta/${ORDER_NUMBER}/`);
  });

  it('writes the English confirmation in English only, with the English link (T1.1)', async () => {
    const { send } = await sentFor([event('ORDER_CONFIRMED', 'en')]);
    const [message] = send.mock.calls.map(([sent]) => sent);
    expect(message.subject).toBe(
      `We confirmed your order ${ORDER_NUMBER} at YĒKORA`
    );
    expect(message.html).toContain('<html lang="en">');
    expect(message.text).toContain('2P tent');
    expect(message.text).toContain('Payment method: Card');
    expect(message.text).not.toMatch(/\b(Pedido|Tarjeta|Gracias)\b/);
    expect(message.text).toContain(
      `https://yekora.mx/en/account/${ORDER_NUMBER}/`
    );
  });

  it.each([
    [
      'ORDER_EXPIRED',
      undefined,
      `Tu pedido ${ORDER_NUMBER} venció sin pago`,
      'No se hizo ningún cargo',
      'https://yekora.mx/catalogo/',
    ],
    [
      'ORDER_EXPIRED',
      'en',
      `Your order ${ORDER_NUMBER} expired unpaid`,
      'You were not charged',
      'https://yekora.mx/en/catalog/',
    ],
    [
      'ORDER_CANCELLED',
      undefined,
      `Cancelamos tu pedido ${ORDER_NUMBER}`,
      'No se hizo ningún cargo',
      'https://yekora.mx/catalogo/',
    ],
    [
      'ORDER_CANCELLED',
      'en',
      `We cancelled your order ${ORDER_NUMBER}`,
      'You were not charged',
      'https://yekora.mx/en/catalog/',
    ],
  ])(
    'sends the %s notice (%s) with the order and a way back to the store',
    async (type, locale, subject, saying, link) => {
      const { send } = await sentFor([event(type, locale)]);
      const [message] = send.mock.calls.map(([sent]) => sent);
      expect(message.subject).toBe(subject);
      expect(message.text).toContain(saying);
      expect(message.html).toContain(saying);
      expect(message.text).toContain(link);
      expect(message.text).toContain('TENT');
      expect(message.to).toBe('ana@example.test');
    }
  );

  it('leaves out the optional parts of an address (no interior number, no references) and a message holds nothing it was not given', async () => {
    const made = orderDb([event('ORDER_CONFIRMED')], orderRow(), {
      interiorNumber: undefined,
      references: undefined,
    });
    const { send } = await sentFor([], made);
    const [message] = send.mock.calls.map(([sent]) => sent);
    expect(message.text).toContain('Av. Barones 209\n');
    expect(message.text).not.toContain('int.');
    expect(message.text).not.toContain('Portón negro');
  });

  it('keeps the buyer’s data out of the queue, the statements and the logs: only the order id travels (T2.2)', async () => {
    const { sql } = await sentFor([event('ORDER_CONFIRMED')]);
    const everything =
      JSON.stringify(sql) + JSON.stringify(log.error.mock.calls);
    for (const secret of ['Ana Flores', 'ana@example.test', 'Av. Barones']) {
      expect(everything).not.toContain(secret);
    }
    expect(
      sql.find(({ text }) => text.startsWith('SELECT o.order_number'))?.params
    ).toEqual([7]);
  });

  it('retries a message whose order cannot be read or opened, keeping its state (test plan 4)', async () => {
    const missing = await sentFor(
      [event('ORDER_CONFIRMED')],
      orderDb([event('ORDER_CONFIRMED')], null)
    );
    expect(missing.send).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalledWith(
      { outboxId: 1, attempts: 1 },
      'outbox send failed'
    );
    const failed = missing.sql.find(({ text }) =>
      text.startsWith('UPDATE outbox_events SET status = ?')
    );
    expect(failed?.params[0]).toBe('PENDING');
    expect(failed?.params[3]).toBe('Order not found');
  });

  it('retries, and never sends, while the key of the buyer’s data is not configured', async () => {
    const { db, sql } = orderDb([event('ORDER_CONFIRMED')]);
    const send = vi.fn(async () => undefined);
    const outbox = createOutboxDispatcher({
      db,
      totpKey: KEY,
      authSecret: KEY,
      apiUrl: 'https://apiv1.yekora.mx',
      piiKey: null,
      siteUrl: 'https://yekora.mx',
      send,
      now: () => NOW,
      log,
    });
    outbox.kick();
    await outbox.drain();
    expect(send).not.toHaveBeenCalled();
    expect(
      sql.find(({ text }) =>
        text.startsWith('UPDATE outbox_events SET status = ?')
      )?.params[3]
    ).toBe('CHECKOUT_PII_KEY is not set');
  });
});

describe('the language of every mail: event, account, guest order, es-MX (FC 067 T1.1, T2.1)', () => {
  const challengeId = 'c0000000-0000-4000-8000-000000000009';
  const identity = (type: string, locale?: string) =>
    row(1, {
      event_type: type,
      payload: JSON.stringify({
        userId: USER,
        challengeId,
        code: encryptTotpSecret(KEY, challengeId, Buffer.from('482913')),
        token: encryptTotpSecret(KEY, USER, Buffer.from('a'.repeat(64))),
        locale,
      }),
    });

  async function identityMail(
    type: string,
    account: string,
    explicit?: string
  ) {
    const { db, sql } = outboxDb([[identity(type, explicit)]], {
      locale: account,
    });
    const { outbox, send } = dispatcher(db);
    outbox.kick();
    await outbox.drain();
    return {
      message: send.mock.calls[0][0],
      asked: sql.filter(({ text }) =>
        text.startsWith('SELECT preferred_locale FROM users')
      ),
    };
  }

  it.each([
    [
      'SIGN_IN_CODE',
      'Your YĒKORA sign-in code',
      'Tu código de acceso a YĒKORA',
    ],
    [
      'PASSWORD_RESET',
      'Reset your YĒKORA password',
      'Restablece tu contraseña de YĒKORA',
    ],
    [
      'PASSWORD_CHANGED',
      'You changed your YĒKORA password',
      'Cambiaste tu contraseña de YĒKORA',
    ],
    [
      'TOTP_ENABLED',
      'You turned on two-step verification on YĒKORA',
      'Activaste la verificación en dos pasos en YĒKORA',
    ],
    [
      'TOTP_DISABLED',
      'Two-step verification was turned off on YĒKORA',
      'La verificación en dos pasos se desactivó en YĒKORA',
    ],
    [
      'TOTP_RECOVERED',
      'We reset your two-step verification on YĒKORA',
      'Restablecimos tu verificación en dos pasos en YĒKORA',
    ],
    [
      'TOTP_BACKUP_CODES_REGENERATED',
      'New backup codes were created on YĒKORA',
      'Se generaron nuevos códigos de respaldo en YĒKORA',
    ],
  ])(
    '%s: the preference of the account decides when the event names no language',
    async (type, english, spanish) => {
      const en = await identityMail(type, 'en');
      expect(en.message.subject).toBe(english);
      expect(en.message.html).toContain('<html lang="en">');
      expect(en.asked[0].params).toEqual([USER]);
      const es = await identityMail(type, 'es-MX');
      expect(es.message.subject).toBe(spanish);
    }
  );

  it('an explicit language of the event beats the account, in either direction (X ∧ E, X ∧ ¬E)', async () => {
    expect(
      (await identityMail('TOTP_ENABLED', 'es-MX', 'en')).message.html
    ).toContain('<html lang="en">');
    expect(
      (await identityMail('TOTP_ENABLED', 'en', 'es-MX')).message.html
    ).toContain('<html lang="es-MX">');
  });

  it('a language outside the catalog in the event is skipped, and the account decides', async () => {
    expect(
      (await identityMail('TOTP_ENABLED', 'en', 'fr')).message.html
    ).toContain('<html lang="en">');
  });

  it('writes Mexican Spanish when the account holds no preference at all (T1.1 last row)', async () => {
    const { db } = outboxDb([[identity('TOTP_ENABLED')]], { locale: null });
    const { outbox, send } = dispatcher(db);
    outbox.kick();
    await outbox.drain();
    expect(send.mock.calls[0][0].html).toContain('<html lang="es-MX">');
  });

  it('does not guess a language for an account that is gone: no address, so it is retried', async () => {
    const { db } = outboxDb([[identity('TOTP_ENABLED')]], { users: false });
    const { outbox, send } = dispatcher(db);
    outbox.kick();
    await outbox.drain();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('the language of an order mail (FC 067 T1.1, T2.1)', () => {
  const ORDER_NUMBER = 'YEK-2026-AB12CD34';
  const seal = (field: Parameters<typeof encryptPii>[2], value: string) =>
    encryptPii(PII_KEY, ORDER_NUMBER, field, value);
  const base = {
    order_number: ORDER_NUMBER,
    created_at: new Date('2026-11-21T20:00:00Z'),
    method_es: 'Tarjeta',
    method_en: 'Card',
    items_total_mxn_cents: 185000,
    shipping_total_mxn_cents: 15000,
    items_tax_mxn_cents: 25517,
    shipping_tax_mxn_cents: 2069,
    total_mxn_cents: 200000,
    customer_name_enc: seal('customer_name', 'Ana Flores'),
    customer_email_enc: seal('customer_email', 'ana@example.test'),
    shipping_address_enc: seal(
      'shipping_address',
      JSON.stringify({
        street: 'Av. Barones',
        exteriorNumber: '209',
        neighborhood: 'Las Américas',
        municipality: 'Guadalupe',
        stateCode: 'ZAC',
        postalCode: '98612',
      })
    ),
  };

  async function orderMail(
    order: { order_locale: string; account_locale: string | null },
    explicit?: string
  ) {
    const queued = row(1, {
      event_type: 'ORDER_CONFIRMED',
      payload: JSON.stringify({ orderId: 7, locale: explicit }),
    });
    const db = {
      async query(text: string) {
        if (text.startsWith('SELECT id, event_type')) return [queued];
        if (text.startsWith("UPDATE outbox_events SET status = 'PROCESSING'"))
          return { affectedRows: 1 };
        if (text.startsWith('SELECT o.order_number'))
          return [{ ...base, ...order }];
        if (text.startsWith('SELECT i.sku'))
          return [
            {
              sku: 'TENT',
              quantity: 1,
              unit_price_mxn_cents: 185000,
              line_total_mxn_cents: 185000,
              name_es: 'Tienda',
              name_en: 'Tent',
            },
          ];
        if (text.startsWith('SELECT z.name_es'))
          return [{ name_es: 'Zacatecas', name_en: 'Zacatecas' }];
        return [];
      },
    } as unknown as Db & Transactional;
    const { outbox, send } = dispatcher(db);
    outbox.kick();
    await outbox.drain();
    return send.mock.calls[0][0];
  }

  it('the account of the buyer decides over the language of the order (account before order)', async () => {
    const english = await orderMail({
      order_locale: 'es-MX',
      account_locale: 'en',
    });
    expect(english.html).toContain('<html lang="en">');
    expect(english.subject).toContain('We confirmed your order');
    const spanish = await orderMail({
      order_locale: 'en',
      account_locale: 'es-MX',
    });
    expect(spanish.html).toContain('<html lang="es-MX">');
  });

  it('a guest has no account: the language of the order decides', async () => {
    const english = await orderMail({
      order_locale: 'en',
      account_locale: null,
    });
    expect(english.html).toContain('<html lang="en">');
    expect(english.text).toContain('Payment method: Card');
    const spanish = await orderMail({
      order_locale: 'es-MX',
      account_locale: null,
    });
    expect(spanish.html).toContain('<html lang="es-MX">');
  });

  it('an explicit language of the event beats both (es-MX stays Spanish for an English account)', async () => {
    const spanish = await orderMail(
      { order_locale: 'en', account_locale: 'en' },
      'es-MX'
    );
    expect(spanish.html).toContain('<html lang="es-MX">');
    const english = await orderMail(
      { order_locale: 'es-MX', account_locale: 'es-MX' },
      'en'
    );
    expect(english.html).toContain('<html lang="en">');
  });

  it('a value in the order outside the catalog never reaches the message: Mexican Spanish', async () => {
    const message = await orderMail({
      order_locale: 'xx',
      account_locale: null,
    });
    expect(message.html).toContain('<html lang="es-MX">');
  });
});

describe('the alerts of the payments (FC 075 T2.4)', () => {
  const alert = (id: number, type: string, extra: object, locale: string) =>
    row(id, {
      event_type: type,
      payload: JSON.stringify({ userId: USER, locale, ...extra }),
    });

  it.each(['es-MX', 'en'])(
    'writes the three notices in %s, with the mode or the processor and no secret',
    async (locale) => {
      const { db } = outboxDb([
        [
          alert(1, 'PAYMENTS_MODE_APPROVED', { targetMode: 'live' }, locale),
          alert(2, 'PAYMENTS_PROBE_FAILED', { processor: 'STRIPE' }, locale),
          alert(
            3,
            'WEBHOOK_SIGNATURE_ANOMALY',
            { processor: 'MERCADO_PAGO' },
            locale
          ),
        ],
      ]);
      const { outbox, send } = dispatcher(db);
      outbox.kick();
      await outbox.drain();
      const [mode, probe, anomaly] = send.mock.calls.map(([m]) => m);
      // The mode in the words of the mail's language, never its raw value (FC 100 F3).
      expect(mode.text).toContain(
        locale === 'en'
          ? 'live mode (real charges)'
          : 'modo real (cobros reales)'
      );
      expect(mode.text).not.toContain('«live»');
      expect(probe.text).toContain('STRIPE');
      expect(anomaly.text).toContain('MERCADO_PAGO');
      for (const message of [mode, probe, anomaly]) {
        expect(message.subject.length).toBeGreaterThan(0);
        expect(message.html).toContain(
          `<html lang="${locale === 'en' ? 'en' : 'es-MX'}">`
        );
        expect(message.text).not.toMatch(/sk_|whsec_/);
      }
    }
  );

  it.each([
    ['es-MX', '10 de diciembre de 2026', 'mantenimiento'],
    ['en', 'December 10, 2026', 'maintenance'],
  ])(
    'writes the notices of the maintenance window in %s, with its end in Mexico City (FC 099 T2.3)',
    async (locale, day, word) => {
      const { db } = outboxDb([
        [
          alert(
            1,
            'MAINTENANCE_ENABLED',
            { endsAt: '2026-12-10T20:30:00.000Z' },
            locale
          ),
          alert(2, 'MAINTENANCE_DISABLED', {}, locale),
        ],
      ]);
      const { outbox, send } = dispatcher(db);
      outbox.kick();
      await outbox.drain();
      const [enabled, disabled] = send.mock.calls.map(([m]) => m);
      expect(enabled.text).toContain(day);
      expect(enabled.text).toMatch(/2:30/);
      expect(enabled.subject.toLowerCase()).toContain(word);
      expect(disabled.subject.toLowerCase()).toContain(word);
    }
  );
});

describe('the mail of an invoice (FC 077 T2.6)', () => {
  const NUMBER = 'YEK-2026-AB12CD34';
  const invoice = (locale: string) => ({
    order_number: NUMBER,
    order_locale: locale,
    email_for_invoice_enc: encryptPii(
      PII_KEY,
      NUMBER,
      'invoice_email',
      'factura@example.test'
    ),
    xml_filename: `${NUMBER}-factura.xml`,
    xml_data: Buffer.from('<x/>'),
    pdf_filename: `${NUMBER}-factura.pdf`,
    pdf_data: Buffer.from('%PDF-'),
  });
  const event = row(1, {
    event_type: 'INVOICE_DELIVERED',
    payload: JSON.stringify({ requestId: 12, orderId: 7 }),
  });

  const run = async (found: object[], piiKey: Buffer | null = PII_KEY) => {
    const send = vi.fn(async () => undefined);
    const errors: unknown[] = [];
    let served = false;
    const db = {
      async query(text: string) {
        if (text.startsWith('SELECT id, event_type')) {
          const due = served ? [] : [event];
          served = true;
          return due;
        }
        if (text.startsWith('SELECT o.order_number')) return found;
        if (text.startsWith("UPDATE outbox_events SET status = 'PROCESSING'"))
          return { affectedRows: 1 };
        if (text.startsWith('UPDATE outbox_events SET status = ?'))
          errors.push(text);
        return [];
      },
    } as unknown as Db & Transactional;
    const dispatcher = createOutboxDispatcher({
      db,
      totpKey: KEY,
      authSecret: KEY,
      apiUrl: 'https://apiv1.yekora.mx',
      piiKey,
      siteUrl: 'https://yekora.mx',
      send,
      now: () => NOW,
      log: { error: () => undefined, warn: () => undefined },
      wait: async () => undefined,
    });
    dispatcher.kick();
    await dispatcher.drain();
    return { send, errors };
  };

  it.each([
    ['es-MX', 'Tu factura del pedido'],
    ['en', 'Your invoice for order'],
  ])(
    'attaches the XML and the PDF and opens the address only to send it (%s)',
    async (locale, subject) => {
      const { send } = await run([invoice(locale)]);
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'factura@example.test',
          subject: `${subject} ${NUMBER}`,
          attachments: [
            expect.objectContaining({ filename: `${NUMBER}-factura.xml` }),
            expect.objectContaining({ contentType: 'application/pdf' }),
          ],
        })
      );
    }
  );

  it.each([
    ['the invoice was cancelled', [], PII_KEY],
    ['there is no key of personal data', [invoice('es-MX')], null],
  ])('sends nothing when %s', async (_case, found, key) => {
    const { send, errors } = await run(found, key);
    expect(send).not.toHaveBeenCalled();
    expect(errors).toHaveLength(1);
  });
});

describe('the cancelled account (FC 080 T2.2, T2.6)', () => {
  const GONE = 'f0000000-0000-4000-8000-00000000000a';
  const cancelled = (locale: string, blocked: object = {}) =>
    row(1, {
      event_type: 'ACCOUNT_CANCELLED',
      payload: JSON.stringify({
        userId: GONE,
        contact: encryptTotpSecret(
          KEY,
          GONE,
          Buffer.from(
            JSON.stringify({ email: 'gone@example.test', name: 'Ana' })
          )
        ),
        locale,
        ...blocked,
      }),
    });

  it.each([
    ['es-MX', 'Tu cuenta de YĒKORA se canceló', 'Hola, Ana: cancelamos'],
    ['en', 'Your YĒKORA account was cancelled', 'Hello, Ana: we cancelled'],
  ])(
    'writes to the sealed address in %s, with no account left to read',
    async (locale, subject, greeting) => {
      const { db, sql } = outboxDb([[cancelled(locale)]], { users: false });
      const { outbox, send } = dispatcher(db);
      outbox.kick();
      await outbox.drain();
      const [message] = send.mock.calls[0];
      expect(message.to).toBe('gone@example.test');
      expect(message.subject).toBe(subject);
      expect(message.text).toContain(greeting);
      expect(sql.filter(({ text }) => text.startsWith('SELECT email'))).toEqual(
        []
      );
    }
  );

  it.each([
    [
      'es-MX',
      { blockedOrdersCount: 2, blockedUntilIso: '2037-05-01T06:00:00.000Z' },
      'hasta el 1 de mayo de 2037',
    ],
    [
      'en',
      { blockedOrdersCount: 2, blockedUntilIso: '2037-05-01T06:00:00.000Z' },
      'until May 1, 2037',
    ],
    [
      'es-MX',
      { blockedOrdersCount: 0, blockedUntilIso: null },
      'No tenías pedidos',
    ],
    [
      'en',
      { blockedOrdersCount: 0, blockedUntilIso: null },
      'You had no orders',
    ],
    ['es-MX', {}, 'durante diez años'],
    ['en', {}, 'for ten years'],
  ])(
    'tells the holder what is blocked and until when in %s (FC 096 T2.3): %j',
    async (locale, blocked, words) => {
      const { db } = outboxDb([[cancelled(locale, blocked)]], { users: false });
      const { outbox, send } = dispatcher(db);
      outbox.kick();
      await outbox.drain();
      const [message] = send.mock.calls[0];
      expect(message.text).toContain(words);
      expect(message.text).not.toContain('obligación fiscal');
    }
  );

  const deletion = () =>
    row(2, {
      event_type: 'STRIPE_CUSTOMER_DELETED',
      payload: JSON.stringify({ customerId: 'cus_123' }),
    });

  async function run(forgetCustomer?: (id: string) => Promise<void>) {
    const { db, updates } = outboxDb([[deletion()]]);
    const send = vi.fn(async () => undefined);
    const outbox = createOutboxDispatcher({
      db,
      totpKey: KEY,
      authSecret: KEY,
      apiUrl: 'https://apiv1.yekora.mx',
      piiKey: PII_KEY,
      siteUrl: 'https://yekora.mx',
      send,
      forgetCustomer,
      now: () => NOW,
      log,
      wait: async () => undefined,
    });
    outbox.kick();
    await outbox.drain();
    return { send, updates };
  }

  it('forgets the customer at Stripe without sending any mail', async () => {
    const forget = vi.fn(async () => undefined);
    const { send, updates } = await run(forget);
    expect(forget).toHaveBeenCalledWith('cus_123');
    expect(send).not.toHaveBeenCalled();
    expect(updates("UPDATE outbox_events SET status = 'SENT'")).toHaveLength(1);
  });

  it('keeps it for later while Stripe has no key', async () => {
    const { updates } = await run();
    expect(updates('UPDATE outbox_events SET status = ?')[0]).toEqual(
      expect.arrayContaining(['PENDING', 'STRIPE_NOT_CONFIGURED'])
    );
  });
});

describe('campaign mail (FC 088 T2.2)', () => {
  /** A customer: account ids are hexadecimal UUIDs, as the unsubscribe token expects. */
  const CUSTOMER = 'c0000000-0000-4000-8000-000000000001';

  /** A queued campaign mail. */
  const campaignRow = (id: number, over: Record<string, unknown> = {}) =>
    row(id, {
      event_type: 'CAMPAIGN_EMAIL',
      payload: JSON.stringify({
        campaignId: 9,
        deliveryId: id,
        userId: CUSTOMER,
      }),
      ...over,
    });

  /** What the check right before sending reads. */
  const MAIL = {
    campaign_status: 'QUEUED',
    delivery_status: 'QUEUED',
    email: 'ana@example.test',
    preferred_locale: 'es-MX',
    eligible: 1,
    subject_es: 'Nuevas mochilas',
    body_es: 'Ya llegaron.\n\nVen a verlas.',
    subject_en: 'New backpacks',
    body_en: 'They are here.',
    cta_url: 'https://yekora.mx/catalogo/',
    cta_label_es: 'Ver catálogo',
    cta_label_en: 'Browse catalog',
  };

  function campaignDb(
    runs: ReturnType<typeof row>[][],
    mail: Record<string, unknown> = MAIL
  ) {
    const sql: { text: string; params: readonly unknown[] }[] = [];
    const queue = [...runs];
    const db = {
      async query(text: string, params: readonly unknown[] = []) {
        sql.push({ text, params });
        if (text.startsWith('SELECT id, event_type'))
          return queue.shift() ?? [];
        if (text.startsWith("UPDATE outbox_events SET status = 'PROCESSING'"))
          return { affectedRows: 1 };
        if (text.startsWith('SELECT c.status AS campaign_status'))
          return [mail];
        if (text.startsWith('SELECT email FROM users'))
          return [{ email: 'ana@example.test' }];
        if (text.startsWith('SELECT status FROM email_campaigns'))
          return [{ status: 'QUEUED' }];
        if (text.startsWith('UPDATE email_campaign_deliveries SET status = ?'))
          return { affectedRows: 1 };
        return [];
      },
      transaction(work: (tx: unknown) => Promise<unknown>) {
        return work(this);
      },
    } as unknown as Db & Transactional;
    const ran = (start: string) =>
      sql.filter(({ text }) => text.startsWith(start));
    return { db, sql, ran };
  }

  type Sent = Message & { headers?: Record<string, string> };

  it('sends in the recipient’s language with the button, the footer link and the RFC 8058 headers', async () => {
    const { db, sql, ran } = campaignDb([[campaignRow(1)]]);
    const send = vi.fn<(message: Sent) => Promise<void>>(async () => undefined);
    const { outbox } = dispatcher(db, send);
    outbox.kick();
    await outbox.drain();
    expect(sql[2].text).toContain("ORDER BY event_type = 'CAMPAIGN_EMAIL', id");
    const message = send.mock.calls[0][0];
    expect(message).toMatchObject({
      to: 'ana@example.test',
      subject: 'Nuevas mochilas',
    });
    const token = /token=([^>&\s"]+)/.exec(
      message.headers?.['List-Unsubscribe'] as string
    )?.[1] as string;
    expect(message.headers).toEqual({
      'List-Unsubscribe': `<https://apiv1.yekora.mx/v1/campaigns/unsubscribe?token=${token}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    expect(readUnsubscribeToken(KEY, token, NOW)).toEqual({
      userId: CUSTOMER,
    });
    expect(message.text).toContain('Ya llegaron.\n\nVen a verlas.');
    expect(message.text).toContain('Ver catálogo: https://yekora.mx/catalogo/');
    expect(message.text).toContain(
      `Dejar de recibir correos comerciales: https://yekora.mx/desuscribir/?token=${token}`
    );
    expect(message.html).not.toContain('New backpacks');
    expect(ran("UPDATE outbox_events SET status = 'SENT'")[0].params).toEqual([
      NOW,
      1,
    ]);
    expect(ran('UPDATE email_campaign_deliveries')[0].params).toEqual([
      'SENT',
      NOW,
      1,
      9,
      'SENT',
    ]);
  });

  it('writes English without a button when the campaign has none', async () => {
    const { db } = campaignDb([[campaignRow(1)]], {
      ...MAIL,
      preferred_locale: 'en',
      cta_url: null,
      cta_label_es: null,
      cta_label_en: null,
    });
    const send = vi.fn<(message: Sent) => Promise<void>>(async () => undefined);
    const { outbox } = dispatcher(db, send);
    outbox.kick();
    await outbox.drain();
    const message = send.mock.calls[0][0];
    expect(message.subject).toBe('New backpacks');
    expect(message.text).toContain('https://yekora.mx/en/unsubscribe/?token=');
    expect(message.text).not.toContain('Browse catalog');
  });

  it.each([
    ['CANCELLED', { campaign_status: 'CANCELLED' }],
    ['SKIPPED_OPT_OUT', { eligible: 0 }],
  ] as const)(
    'sends nothing and closes the delivery as %s, spending no quota',
    async (outcome, over) => {
      const { db, ran } = campaignDb([[campaignRow(1)]], { ...MAIL, ...over });
      const { outbox, send, wait } = dispatcher(db);
      outbox.kick();
      await outbox.drain();
      expect(send).not.toHaveBeenCalled();
      expect(wait).not.toHaveBeenCalled();
      expect(ran("UPDATE outbox_events SET status = 'SENT'")[0].params).toEqual(
        [null, 1]
      );
      expect(ran('UPDATE email_campaign_deliveries')[0].params[0]).toBe(
        outcome
      );
    }
  );

  it('keeps 4 seconds between campaign mails, across runs too, and 1 second for the rest', async () => {
    const { db } = campaignDb([
      [row(5), campaignRow(1), campaignRow(2)],
      [campaignRow(3)],
    ]);
    const { outbox, wait } = dispatcher(db);
    outbox.kick();
    await outbox.drain();
    outbox.kick();
    await outbox.drain();
    expect(wait.mock.calls).toEqual([[4000], [4000]]);
  });

  it('ends a run of campaign mail when a kick asks for another, so its mail goes first', async () => {
    const { db, ran } = campaignDb([
      [campaignRow(1), campaignRow(2)],
      [row(5)],
      [],
    ]);
    const send = vi.fn<(message: Sent) => Promise<void>>(async () => {
      outbox.kick();
    });
    const { outbox } = dispatcher(db, send);
    outbox.kick();
    await outbox.drain();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0].subject).toBe(
      'Activaste la verificación en dos pasos en YĒKORA'
    );
    expect(ran('SELECT id, event_type')).toHaveLength(3);
  });

  it('retries a failed campaign mail and fails its delivery only on the last retry', async () => {
    const { db, ran } = campaignDb([
      [campaignRow(1), campaignRow(2, { retry_count: 4 })],
    ]);
    const send = vi.fn<(message: Sent) => Promise<void>>(async () => {
      throw new Error('smtp down');
    });
    const { outbox } = dispatcher(db, send);
    outbox.kick();
    await outbox.drain();
    const retries = ran('UPDATE outbox_events SET status = ?');
    expect(retries.map(({ params }) => params[0])).toEqual([
      'PENDING',
      'FAILED',
    ]);
    const closed = ran('UPDATE email_campaign_deliveries');
    expect(closed).toHaveLength(1);
    expect(closed[0].params.slice(0, 3)).toEqual(['FAILED', null, 2]);
  });
});

describe('back-in-stock mail (FC 093)', () => {
  const CUSTOMER = 'c0000000-0000-4000-8000-000000000002';
  const alertRow = (over: Record<string, unknown> = {}) =>
    row(1, {
      event_type: 'STOCK_BACK_IN_STOCK',
      payload: JSON.stringify({ userId: CUSTOMER, productId: 7 }),
      ...over,
    });

  /** A database with one waiting alert: the account and the product it asked about. */
  function alertDb(
    locale: string,
    product: Record<string, unknown> | null,
    runs = [[alertRow()]]
  ) {
    const queue = [...runs];
    return {
      async query(text: string) {
        if (text.startsWith('SELECT id, event_type'))
          return queue.shift() ?? [];
        if (text.startsWith("UPDATE outbox_events SET status = 'PROCESSING'"))
          return { affectedRows: 1 };
        if (text.startsWith('SELECT email FROM users'))
          return [{ email: 'ana@example.test' }];
        if (text.startsWith('SELECT preferred_locale FROM users'))
          return [{ preferred_locale: locale }];
        if (text.startsWith('SELECT p.slug, p.sku, f.slug AS familySlug'))
          return product === null ? [] : [product];
        return [];
      },
    } as unknown as Db & Transactional;
  }

  const TENT = { slug: 'tent-2p', name_es: 'Tienda 2P', name_en: 'Tent 2P' };

  it.each([
    ['es-MX', 'https://yekora.mx/catalogo/bota/?sku=BOTA-N-26'],
    ['en', 'https://yekora.mx/en/catalog/bota/?sku=BOTA-N-26'],
  ])(
    'opens a variant in the page of its family, already chosen (FC 148 B1, %s)',
    async (locale, url) => {
      const boot = {
        slug: 'bota-negra-26',
        sku: 'BOTA-N-26',
        familySlug: 'bota',
        name_es: 'Bota — Negro, 26',
        name_en: 'Boot — Black, 26',
      };
      const { outbox, send } = dispatcher(alertDb(locale, boot));
      outbox.kick();
      await outbox.drain();
      const message = send.mock.calls[0][0] as Message;
      expect(message.text).toContain(url);
      expect(message.html).toContain(url);
    }
  );

  /** The alert database with what `mail_templates` answers for the kind, or a failure. */
  function withTemplates(rows: unknown[] | Error) {
    const base = alertDb('es-MX', TENT);
    return {
      async query(text: string, params: readonly unknown[] = []) {
        if (
          text.startsWith('SELECT locale, subject, heading, paragraphs_json')
        ) {
          if (rows instanceof Error) throw rows;
          return rows;
        }
        return base.query(text, params);
      },
    } as unknown as Db & Transactional;
  }

  /** The store's own words for the alert, in Spanish. */
  const custom = (over: Record<string, unknown> = {}) => ({
    locale: 'es-MX',
    subject: '¡Llegó {product}!',
    heading: 'De vuelta',
    paragraphs_json: '["Ya hay {product}. Dudas: {support}."]',
    ...over,
  });

  it('FC 102 T1.2 ⊤ ⊤: sends the store’s words, tokens resolved, and keeps the fixed parts', async () => {
    const { outbox, send } = dispatcher(withTemplates([custom()]));
    outbox.kick();
    await outbox.drain();
    const message = send.mock.calls[0][0] as Message;
    expect(message.subject).toBe('¡Llegó Tienda 2P!');
    expect(message.text).toContain(
      'Ya hay Tienda 2P. Dudas: contacto@yekora.mx.'
    );
    expect(message.text).toContain('https://yekora.mx/catalogo/tent-2p/');
    expect(log.warn).not.toHaveBeenCalled();
  });

  it.each([
    ['⊤ ⊥: a row the gate refuses', [custom({ heading: '<b>Hola</b>' })]],
    ['⊥ ⊥: a database that fails', new Error('mail_templates gone')],
  ])(
    'FC 102 T1.2 %s: sends the defaults, logs the fallback and never stops the mail',
    async (_case, rows) => {
      const { outbox, send } = dispatcher(withTemplates(rows));
      outbox.kick();
      await outbox.drain();
      expect((send.mock.calls[0][0] as Message).subject).toBe(
        'Tienda 2P volvió a estar disponible en YĒKORA'
      );
      expect(log.warn).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'STOCK_BACK_IN_STOCK' }),
        'mail_template.fallback_default'
      );
    }
  );

  it('tells the account in Spanish, links the product and carries its own unsubscribe', async () => {
    const { outbox, send } = dispatcher(alertDb('es-MX', TENT));
    outbox.kick();
    await outbox.drain();
    const message = send.mock.calls[0][0] as Message & {
      headers: Record<string, string>;
    };
    expect(message.subject).toBe(
      'Tienda 2P volvió a estar disponible en YĒKORA'
    );
    expect(message.text).toContain('https://yekora.mx/catalogo/tent-2p/');
    expect(message.text).toContain(
      'La disponibilidad y el precio corresponden al inventario vigente al momento de tu compra.'
    );
    const token = /token=([^>&\s"]+)/.exec(
      message.headers['List-Unsubscribe']
    )?.[1] as string;
    expect(message.headers).toEqual({
      'List-Unsubscribe': `<https://apiv1.yekora.mx/v1/stock-alerts/unsubscribe?token=${token}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    expect(readStockAlertToken(KEY, token, NOW)).toEqual({ userId: CUSTOMER });
    expect(message.text).toContain(
      `https://yekora.mx/desuscribir/?kind=stock-alerts&token=${token}`
    );
    expect(message.text).toContain('Dejar de recibir avisos de disponibilidad');
  });

  it('writes English with the English page, and falls back to the Spanish name when there is none', async () => {
    const { outbox, send } = dispatcher(
      alertDb('en', { ...TENT, name_en: null })
    );
    outbox.kick();
    await outbox.drain();
    const message = send.mock.calls[0][0];
    expect(message.subject).toBe('Tienda 2P is back in stock at YĒKORA');
    expect(message.text).toContain('https://yekora.mx/en/catalog/tent-2p/');
    expect(message.text).toContain(
      'https://yekora.mx/en/unsubscribe/?kind=stock-alerts'
    );
    expect(message.text).toContain('Stop receiving back-in-stock alerts');
  });

  it('fails, to be retried, when the product no longer exists', async () => {
    const { outbox, send } = dispatcher(alertDb('es-MX', null));
    outbox.kick();
    await outbox.drain();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('the invitation to the staff, STAFF_INVITED (FC 100 T0.1, T2.1, O4, O10)', () => {
  const token = 'b'.repeat(64);
  const invite = (over: Record<string, unknown> = {}) =>
    row(1, {
      event_type: 'STAFF_INVITED',
      payload: JSON.stringify({
        userId: USER,
        token: encryptTotpSecret(KEY, USER, Buffer.from(token)),
        roles: ['admin', 'bodega'],
        existing: false,
        ...over,
      }),
    });

  /** The outbox of one invitation, with the catalog of roles the mail names. */
  async function sentFor(
    event: ReturnType<typeof row>,
    locale: string | null = 'es-MX'
  ) {
    const base = outboxDb([[event]], { locale });
    const db = {
      async query(text: string, params: readonly unknown[] = []) {
        if (text.startsWith('SELECT id, name FROM roles')) {
          base.sql.push({ text, params });
          return [
            { id: 'admin', name: 'Administrador' },
            { id: 'bodega', name: 'Bodega' },
          ];
        }
        return base.db.query(text, params);
      },
    } as unknown as Db & Transactional;
    const { outbox, send } = dispatcher(db);
    outbox.kick();
    await outbox.drain();
    return { message: send.mock.calls[0][0], sql: base.sql };
  }

  it('sends its own branded mail with the roles by name, the 24-hour welcome link and the second factor, never the words of a reset', async () => {
    const { message, sql } = await sentFor(invite());
    expect(message.subject).toBe('Te invitaron al personal de YĒKORA');
    const link = `https://yekora.mx/cuenta/?action=reset-password&token=${token}&invite=1`;
    for (const body of [message.text, message.html ?? '']) {
      expect(body).toContain('con el rol de Administrador, Bodega');
      expect(body).toContain('24 horas');
      expect(body).toContain('verificación en dos pasos');
      expect(body).toContain('contacto@yekora.mx');
      expect(body).not.toContain('ignora este correo');
      expect(body).not.toContain('Restablece');
    }
    expect(message.text).toContain(link);
    expect(message.html).toContain(link.replaceAll('&', '&amp;'));
    expect(message.html).toContain('Elegir mi contraseña');
    expect(
      sql.find(({ text }) => text.startsWith('SELECT id, name FROM roles'))
        ?.params
    ).toEqual([['admin', 'bodega']]);
  });

  it('tells a person who already has a password to sign in as usual (O4)', async () => {
    const { message } = await sentFor(invite({ existing: true }));
    expect(message.text).toContain('Ya tienes cuenta');
    expect(message.html).toContain('Elegir una contraseña nueva');
  });

  it('writes the whole invitation in English, with the English names of the store roles and the owner’s name for its own (O10)', async () => {
    const { message } = await sentFor(invite(), 'en');
    expect(message.subject).toBe('You were invited to the YĒKORA staff');
    expect(message.text).toContain('with the role of Administrator, Bodega');
    expect(message.text).toContain(
      `https://yekora.mx/en/account/?action=reset-password&token=${token}&invite=1`
    );
    expect(message.text).toContain('Choose my password');
    const existing = await sentFor(invite({ existing: true }), 'en');
    expect(existing.message.text).toContain('You already have an account');
    expect(existing.message.text).toContain('Choose a new password');
  });

  it('names no role when the event carries none, without asking the catalog', async () => {
    const { message, sql } = await sentFor(invite({ roles: [] }));
    expect(message.text).toContain('con el rol de .');
    expect(
      sql.some(({ text }) => text.startsWith('SELECT id, name FROM roles'))
    ).toBe(false);
  });
});

describe('every kind of mail, in both languages (FC 100 F3, T1.3, T2.5)', () => {
  /** Words only Spanish copy uses, and words only English copy uses. */
  const SPANISH = /\b(tu|tus|pedido|cuenta|contraseña|escríbenos|Hola|para)\b/i;
  const ENGLISH = /\b(your|the|order|account|password|write|Hello|with)\b/i;
  const SUPPORT = 'contacto@yekora.mx';
  const cases = MAIL_KINDS.flatMap((kind) =>
    MAIL_LOCALES.map((locale) => [kind, locale] as const)
  );
  const subjects = async (locale: (typeof MAIL_LOCALES)[number]) =>
    Promise.all(
      MAIL_KINDS.map(
        async (kind) => (await renderSample(kind, locale)).message.subject
      )
    );

  it('covers the closed catalog: every queued event and the campaign, 25 kinds', () => {
    // FC 102 F2: the panel's test wraps a kind and is not one; the catalog stays at 25.
    expectTypeOf<
      Exclude<MailEvent['type'], 'MAIL_TEMPLATE_TEST'> | 'CAMPAIGN_EMAIL'
    >().toEqualTypeOf<MailKind>();
    expect(new Set(MAIL_KINDS).size).toBe(25);
    expect(cases).toHaveLength(50);
  });

  it.each(cases)(
    '%s in %s: the brand template, both bodies, one language, no address but its own',
    async (kind, locale) => {
      const { message } = await renderSample(kind, locale);
      const html = message.html ?? '';
      // H · EMAIL_TEMPLATE_MISSING: the brand template, in the language of the message.
      expect(html).toContain(`<html lang="${locale}">`);
      expect(html).toContain('alt="YĒKORA"');
      // M · EMAIL_MULTIPART_INVALID: a plain-text body and an HTML body, both valid.
      expect(() => assertMultipart(html, message.text)).not.toThrow();
      // I · EMAIL_COPY_OR_LOCALE_INVALID: one language only, and no one's address but the
      // recipient's and the store's: nothing of the owner.
      // Links are addresses, not words: `reset-password` is the same in both languages.
      const copy = `${message.subject}\n${message.text}`.replaceAll(
        /https?:\/\/\S+/g,
        ''
      );
      expect(copy).not.toMatch(locale === 'en' ? SPANISH : ENGLISH);
      expect(message.to).toBe(SAMPLE_RECIPIENT);
      const addresses = message.text
        .split(/\s+/)
        .filter((word) => word.includes('@'))
        .map((word) => word.replace(/^[(<]/, '').replace(/[.,;:)>]$/, ''));
      for (const address of addresses) {
        expect([SUPPORT, SAMPLE_RECIPIENT]).toContain(address);
      }
    }
  );

  it.each(MAIL_LOCALES)(
    'gives each kind its own subject in %s, never the words of another flow',
    async (locale) => {
      const all = await subjects(locale);
      expect(new Set(all).size).toBe(25);
      const of = async (kind: MailKind) =>
        (await renderSample(kind, locale)).message;
      const [invite, reset, recovered, disabled, receipt, confirmed] =
        await Promise.all(
          (
            [
              'STAFF_INVITED',
              'PASSWORD_RESET',
              'TOTP_RECOVERED',
              'TOTP_DISABLED',
              'POS_RECEIPT_EMAIL',
              'ORDER_CONFIRMED',
            ] as const
          ).map(of)
        );
      // The invitation is never the reset, nor tells anyone to ignore it.
      expect(invite.text).not.toContain(reset.text.split('\n')[0]);
      expect(invite.text).not.toMatch(/ignora este correo|ignore this e-mail/);
      expect(recovered.text).not.toBe(disabled.text);
      expect(receipt.text).not.toBe(confirmed.text);
      expect(receipt.subject).not.toBe(confirmed.subject);
    }
  );
});

describe('the panel’s test, MAIL_TEMPLATE_TEST (FC 102 F2, T1.3, T2.4)', () => {
  /** A queued test of `kind` in `locale`, asked by USER. */
  const test = (kind: MailKind, locale: string) =>
    row(1, {
      event_type: 'MAIL_TEMPLATE_TEST',
      payload: JSON.stringify({ kind, locale, userId: USER }),
    });

  /** The outbox of one test, with `saved` as the store's words of its kind. */
  async function sentFor(
    event: ReturnType<typeof row>,
    saved: Record<string, unknown>[] = []
  ) {
    const base = outboxDb([[event]]);
    const db = {
      async query(text: string, params: readonly unknown[] = []) {
        if (text.includes('FROM mail_templates')) {
          base.sql.push({ text, params });
          return saved;
        }
        return base.db.query(text, params);
      },
    } as unknown as Db & Transactional;
    const { outbox, send } = dispatcher(db);
    outbox.kick();
    await outbox.drain();
    return { send, sql: base.sql };
  }

  it('sends the sample with the store’s words, marked [PRUEBA], to the asker alone', async () => {
    const { send, sql } = await sentFor(test('ORDER_CONFIRMED', 'es-MX'), [
      {
        locale: 'es-MX',
        subject: 'Recibimos tu pedido {order}',
        heading: 'Gracias, {name}',
        paragraphs_json: '["Escríbenos a {support} si algo falla."]',
      },
    ]);
    expect(send).toHaveBeenCalledTimes(1);
    const [message] = send.mock.calls[0];
    expect(message.to).toBe('ana@example.test');
    expect(message.subject).toMatch(/^\[PRUEBA\] Recibimos tu pedido YEK-/);
    expect(message.text).toContain('Escríbenos a contacto@yekora.mx');
    expect(message.text).not.toContain(SAMPLE_RECIPIENT);
    expect(() =>
      assertMultipart(message.html ?? '', message.text)
    ).not.toThrow();
    expect(
      sql.find(({ text }) => text.startsWith('SELECT email FROM users'))?.params
    ).toEqual([USER]);
  });

  it('marks an English test [TEST] and sends a locked kind with its own words, never the store’s', async () => {
    const { send, sql } = await sentFor(test('TOTP_ENABLED', 'en'));
    const [message] = send.mock.calls[0];
    expect(message.subject.startsWith('[TEST] ')).toBe(true);
    expect(message.html).toContain('<html lang="en">');
    expect(sql.some(({ text }) => text.includes('mail_templates'))).toBe(false);
  });

  it('sends a campaign’s sample without its unsubscribe headers: they name no real subscription', async () => {
    const { send } = await sentFor(test('CAMPAIGN_EMAIL', 'en'));
    const [message] = send.mock.calls[0];
    expect(message.subject.startsWith('[TEST] ')).toBe(true);
    expect(Object.keys(message).sort((a, b) => a.localeCompare(b))).toEqual([
      'html',
      'subject',
      'text',
      'to',
    ]);
  });

  it('retries a test whose asker is gone, and sends nothing', async () => {
    const { db, updates } = outboxDb([[test('ORDER_CONFIRMED', 'es-MX')]], {
      users: false,
    });
    const { outbox, send } = dispatcher(db);
    outbox.kick();
    await outbox.drain();
    expect(send).not.toHaveBeenCalled();
    expect(updates('UPDATE outbox_events SET status = ?')[0][0]).toBe(
      'PENDING'
    );
  });
});
