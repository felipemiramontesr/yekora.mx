import { describe, expect, it, vi } from 'vitest';
import type { Db, TxQuery } from './db';
import {
  listMailTemplates,
  previewMailTemplate,
  resetMailTemplate,
  saveMailTemplate,
  testSendMailTemplate,
} from './mailTemplates';

/** T1.3: the tests one person may queue in an hour. */
const TEST_MAIL_PER_HOUR = 5;
import { MAIL_KINDS } from './mailSamples';

/** A database whose `mail_templates` holds `rows`. */
const dbWith = (rows: Record<string, unknown>[]): Db =>
  ({
    query: async () => rows,
  }) as unknown as Db;

const row = (over: Record<string, unknown> = {}) => ({
  event_type: 'ORDER_CONFIRMED',
  locale: 'es-MX',
  subject: 'Tu pedido {order} quedó confirmado',
  heading: 'Gracias',
  paragraphs_json: '["Ya lo tenemos."]',
  version: 3,
  updated_at: new Date('2026-12-13T17:00:00Z'),
  updated_by_name: 'Ana Karen',
  ...over,
});

describe('the rules of each kind (FC 102 T1.1)', () => {
  it('has a rule for every kind: 11 rewritable, 14 locked with no field and no token', async () => {
    const templates = await listMailTemplates(dbWith([]));
    const spanish = templates.filter((t) => t.locale === 'es-MX');
    expect(spanish.map((t) => t.eventType).sort()).toEqual(
      [...MAIL_KINDS].sort()
    );
    expect(
      spanish
        .filter((t) => t.editable)
        .map((t) => t.eventType)
        .sort()
    ).toEqual([
      'INVOICE_DELIVERED',
      'ORDER_CANCELLED',
      'ORDER_CONFIRMED',
      'ORDER_EXPIRED',
      'ORDER_PREPARED',
      'ORDER_REFUNDED',
      'ORDER_SHIPPED',
      'POS_RECEIPT_EMAIL',
      'RETURN_REFUNDED',
      'STAFF_INVITED',
      'STOCK_BACK_IN_STOCK',
    ]);
    for (const t of templates) {
      for (const token of t.requiredTokens) {
        expect(t.allowedTokens).toContain(token);
      }
      expect(t.editable).toBe(t.editableFields.length > 0);
      if (!t.editable) expect(t.allowedTokens).toEqual([]);
    }
    expect(
      spanish.find((t) => t.eventType === 'STAFF_INVITED')?.editableFields
    ).toEqual(['paragraphs[0]']);
    expect(
      spanish.find((t) => t.eventType === 'ORDER_SHIPPED')?.requiredTokens
    ).toEqual(['order', 'carrier', 'tracking']);
  });
});

describe('listMailTemplates (FC 102 F0)', () => {
  it('shows the store’s own words of a rewritable kind, with who saved them and when', async () => {
    const templates = await listMailTemplates(dbWith([row()]));
    const custom = templates.find(
      (t) => t.eventType === 'ORDER_CONFIRMED' && t.locale === 'es-MX'
    );
    expect(custom).toMatchObject({
      source: 'custom',
      version: 3,
      updatedAt: '2026-12-13T17:00:00.000Z',
      updatedByName: 'Ana Karen',
      heading: 'Gracias',
      paragraphs: ['Ya lo tenemos.'],
    });
    expect(custom?.preview.html).toContain('Gracias');
    const english = templates.find(
      (t) => t.eventType === 'ORDER_CONFIRMED' && t.locale === 'en'
    );
    expect(english?.source).toBe('default');
  });

  it('never sends a locked kind with stored words, and ignores a row that is not words', async () => {
    const templates = await listMailTemplates(
      dbWith([
        row({ event_type: 'PASSWORD_RESET', locale: 'en' }),
        row({ locale: 'en', paragraphs_json: '{"not":"a list"}' }),
        row({ event_type: 'ORDER_SHIPPED', paragraphs_json: 'not json' }),
        row({ event_type: 'ORDER_PREPARED', updated_by_name: null }),
      ])
    );
    const of = (kind: string, locale: string) =>
      templates.find((t) => t.eventType === kind && t.locale === locale);
    expect(of('PASSWORD_RESET', 'en')?.source).toBe('default');
    expect(of('ORDER_CONFIRMED', 'en')?.source).toBe('default');
    expect(of('ORDER_SHIPPED', 'es-MX')?.source).toBe('default');
    expect(of('ORDER_PREPARED', 'es-MX')).toMatchObject({
      source: 'custom',
      updatedByName: null,
    });
  });
});

describe('the words the panel edits (FC 102 F1)', () => {
  it('shows a rewritable kind as its template, tokens and all, and a locked one as sent', async () => {
    const templates = await listMailTemplates(dbWith([row({ locale: 'fr' })]));
    const of = (kind: string, locale: string) =>
      templates.find((t) => t.eventType === kind && t.locale === locale);
    expect(of('ORDER_SHIPPED', 'es-MX')?.subject).toBe(
      'Tu pedido {order} va en camino'
    );
    expect(of('ORDER_SHIPPED', 'es-MX')?.preview.text).not.toContain('{order}');
    expect(of('STAFF_INVITED', 'en')?.paragraphs).toEqual([
      'The YĒKORA store invited you to its staff with the role of {roles}.',
    ]);
    expect(of('PASSWORD_RESET', 'es-MX')?.subject).not.toContain('{');
  });
});

/** The draft of an order mail that passes the gate. */
const draft = {
  subject: 'Tu pedido {order} quedó listo',
  heading: 'Gracias, {name}',
  paragraphs: ['Escríbenos a {support}.'],
};

/** Who writes. */
const actor = { userId: 'user-1', ip: '203.0.113.7' };

/**
 * A transaction over one pair of `mail_templates`: `saved` is the row before the write, and each
 * statement is recorded. The row after an INSERT or UPDATE is what the write set.
 */
function txOver(saved: Record<string, unknown> | undefined) {
  let current = saved;
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('FOR UPDATE')) return current ? [current] : [];
    if (sql.startsWith('INSERT INTO mail_templates')) {
      current = row({
        subject: params[0],
        heading: params[1],
        paragraphs_json: params[2],
        version: 1,
        updated_by_name: 'Ana Karen',
      });
    }
    if (sql.startsWith('UPDATE mail_templates')) {
      current = row({
        subject: params[0],
        heading: params[1],
        paragraphs_json: params[2],
        version: Number((current as { version: number }).version) + 1,
      });
    }
    if (sql.startsWith('DELETE FROM mail_templates')) current = undefined;
    return [];
  });
  return { tx: { query } as unknown as TxQuery, query };
}

/** The audit entries a transaction wrote. */
const audits = (query: ReturnType<typeof txOver>['query']) =>
  query.mock.calls
    .filter(([sql]) => String(sql).startsWith('INSERT INTO audit_log'))
    .map(([, params]) => params as unknown[]);

describe('saveMailTemplate · T1.1', () => {
  it('writes a first row at version 1 and traces MAIL_TEMPLATE_UPDATED without personal data', async () => {
    const { tx, query } = txOver(undefined);
    const saved = await saveMailTemplate(
      tx,
      'ORDER_CONFIRMED',
      'es-MX',
      draft,
      actor
    );
    expect(saved).toMatchObject({
      source: 'custom',
      version: 1,
      subject: draft.subject,
      updatedByName: 'Ana Karen',
    });
    const [entry] = audits(query);
    expect(entry.slice(0, 4)).toEqual([
      'user-1',
      'MAIL_TEMPLATE_UPDATED',
      'mail_templates',
      'ORDER_CONFIRMED|es-MX',
    ]);
    expect(entry[4]).toBeNull();
    expect(JSON.parse(entry[5] as string)).toMatchObject({
      subject: draft.subject,
      version: 1,
    });
  });

  it('raises the version of a row already saved and traces it before and after', async () => {
    const { tx, query } = txOver(row({ version: 3 }));
    const saved = await saveMailTemplate(
      tx,
      'ORDER_CONFIRMED',
      'es-MX',
      draft,
      actor
    );
    expect(saved).toMatchObject({ version: 4 });
    const [entry] = audits(query);
    expect(JSON.parse(entry[4] as string)).toMatchObject({ version: 3 });
    expect(JSON.parse(entry[5] as string)).toMatchObject({ version: 4 });
  });

  it.each([
    ['UNKNOWN', 'es-MX', draft, 'TEMPLATE_NOT_FOUND'],
    ['ORDER_CONFIRMED', 'fr', draft, 'TEMPLATE_NOT_FOUND'],
    ['PASSWORD_RESET', 'es-MX', draft, 'TEMPLATE_LOCKED'],
    [
      'ORDER_CONFIRMED',
      'es-MX',
      { ...draft, heading: 'a@b' },
      'TEMPLATE_CONTENT_INVALID',
    ],
    [
      'ORDER_CONFIRMED',
      'es-MX',
      { ...draft, subject: 'Hola' },
      'TEMPLATE_TOKENS_INVALID',
    ],
  ])(
    'refuses %s/%s and writes nothing (%s)',
    async (kind, locale, body, code) => {
      const { tx, query } = txOver(undefined);
      expect(await saveMailTemplate(tx, kind, locale, body, actor)).toBe(code);
      expect(query).not.toHaveBeenCalled();
    }
  );
});

describe('resetMailTemplate (FC 102 Enmienda 3)', () => {
  it('removes the row, traces MAIL_TEMPLATE_RESET and answers the defaults', async () => {
    const { tx, query } = txOver(row({ version: 2 }));
    const reset = await resetMailTemplate(
      tx,
      'ORDER_CONFIRMED',
      'es-MX',
      actor
    );
    expect(reset).toMatchObject({ source: 'default', version: 0 });
    const [entry] = audits(query);
    expect(entry[1]).toBe('MAIL_TEMPLATE_RESET');
    expect(JSON.parse(entry[4] as string)).toMatchObject({ version: 2 });
    expect(entry[5]).toBeNull();
  });

  it('answers the same with nothing saved, and traces nothing', async () => {
    const { tx, query } = txOver(undefined);
    const reset = await resetMailTemplate(tx, 'ORDER_CONFIRMED', 'en', actor);
    expect(reset).toMatchObject({ source: 'default' });
    expect(audits(query)).toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('refuses a locked or unknown kind', async () => {
    const { tx } = txOver(undefined);
    expect(await resetMailTemplate(tx, 'TOTP_ENABLED', 'en', actor)).toBe(
      'TEMPLATE_LOCKED'
    );
    expect(await resetMailTemplate(tx, 'NOPE', 'en', actor)).toBe(
      'TEMPLATE_NOT_FOUND'
    );
  });
});

describe('previewMailTemplate · T1.4', () => {
  it('renders a valid draft with made-up data and writes nothing', async () => {
    const preview = await previewMailTemplate(
      'ORDER_CONFIRMED',
      'es-MX',
      draft
    );
    expect(preview).toMatchObject({
      subject: 'Tu pedido YEK-2026-000123 quedó listo',
    });
    expect(typeof preview === 'object' && preview.html).toContain(
      'contacto@yekora.mx'
    );
  });

  it.each([
    ['ORDER_CONFIRMED', draft, 'TEMPLATE_VALID'],
    [
      'ORDER_CONFIRMED',
      { ...draft, subject: 'Hola' },
      'TEMPLATE_TOKENS_INVALID',
    ],
    [
      'ORDER_CONFIRMED',
      { ...draft, heading: '<i>' },
      'TEMPLATE_CONTENT_INVALID',
    ],
    [
      'ORDER_CONFIRMED',
      { ...draft, heading: '<{x}>' },
      'TEMPLATE_CONTENT_INVALID',
    ],
    ['SIGN_IN_CODE', draft, 'TEMPLATE_LOCKED'],
    ['SIGN_IN_CODE', { ...draft, subject: 'Hola' }, 'TEMPLATE_LOCKED'],
    ['SIGN_IN_CODE', { ...draft, heading: '<i>' }, 'TEMPLATE_LOCKED'],
    ['SIGN_IN_CODE', { ...draft, heading: '<{x}>' }, 'TEMPLATE_LOCKED'],
  ])('the gate on %s gives %s', async (kind, body, code) => {
    const preview = await previewMailTemplate(kind, 'en', body);
    expect(typeof preview === 'string' ? preview : 'TEMPLATE_VALID').toBe(code);
  });
});

/** A transaction where the asker already queued `sent` tests this hour. */
function txSent(sent: number | string) {
  const query = vi.fn<(sql: string, params?: unknown[]) => Promise<unknown[]>>(
    async (sql) => (sql.startsWith('SELECT COUNT(*)') ? [{ sent }] : [])
  );
  return { tx: { query } as unknown as TxQuery, query };
}

/** The tests a transaction queued. */
const queued = (query: ReturnType<typeof txSent>['query']) =>
  query.mock.calls
    .filter(([sql]) => String(sql).startsWith('INSERT INTO outbox_events'))
    .map(([, params]) => params as unknown[]);

describe('testSendMailTemplate · T1.3 (P, L)', () => {
  it('P ∧ L: queues the envelope to the asker alone, after locking the asker', async () => {
    const { tx, query } = txSent(TEST_MAIL_PER_HOUR - 1);
    expect(await testSendMailTemplate(tx, 'TOTP_ENABLED', 'en', 'user-1')).toBe(
      'TEST_MAIL_QUEUED'
    );
    const [lock, count] = query.mock.calls;
    expect(lock).toEqual([
      'SELECT id FROM users WHERE id = ? FOR UPDATE',
      ['user-1'],
    ]);
    expect(count?.[0]).toContain("event_type = 'MAIL_TEMPLATE_TEST'");
    expect(count?.[0]).toContain('INTERVAL 1 HOUR');
    expect(count?.[1]).toEqual(['user-1']);
    expect(queued(query)).toEqual([
      [
        'MAIL_TEMPLATE_TEST',
        JSON.stringify({
          kind: 'TOTP_ENABLED',
          locale: 'en',
          userId: 'user-1',
        }),
      ],
    ]);
  });

  it('P ∧ ¬L: the fifth test of the hour is the last, and the count may come as text', async () => {
    for (const sent of [TEST_MAIL_PER_HOUR, '9']) {
      const { tx, query } = txSent(sent);
      expect(
        await testSendMailTemplate(tx, 'ORDER_CONFIRMED', 'es-MX', 'user-1')
      ).toBe('TEST_MAIL_RATE_LIMITED');
      expect(queued(query)).toEqual([]);
    }
  });

  it('counts nothing as none', async () => {
    const query = vi.fn(async () => []);
    const tx = { query } as unknown as TxQuery;
    expect(
      await testSendMailTemplate(tx, 'ORDER_CONFIRMED', 'es-MX', 'user-1')
    ).toBe('TEST_MAIL_QUEUED');
  });

  it('¬P, with L or not: an unknown kind or language is refused before anything is read', async () => {
    for (const [kind, locale] of [
      ['NOPE', 'en'],
      ['ORDER_CONFIRMED', 'fr'],
      ['NOPE', 'fr'],
    ] as const) {
      const { tx, query } = txSent(TEST_MAIL_PER_HOUR);
      expect(await testSendMailTemplate(tx, kind, locale, 'user-1')).toBe(
        'TEMPLATE_NOT_FOUND'
      );
      expect(query).not.toHaveBeenCalled();
    }
  });
});
