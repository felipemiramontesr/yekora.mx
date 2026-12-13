import { describe, expect, it } from 'vitest';
import type { Db } from './db';
import { listMailTemplates } from './mailTemplates';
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
