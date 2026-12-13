import { describe, expect, it, vi } from 'vitest';
import type { Db } from './db';
import {
  DEFAULT_WORDS,
  EDITABLE_RULES,
  isEditableKind,
  judgeDraft,
  judgeStored,
  readStoredOverrides,
  SUPPORT_EMAIL,
  wordsOf,
} from './mailWords';

/** A draft of an order mail that passes every rule. */
const good = {
  subject: 'Tu pedido {order}',
  heading: 'Gracias, {name}',
  paragraphs: ['Escríbenos a {support} si algo falla.'],
};

/** The same draft with a token outside the catalog of its kind. */
const badTokens = { ...good, heading: 'Gracias por {product}' };
/** The same draft with markup. */
const badContent = { ...good, heading: '<b>Gracias</b>' };
/** Markup and a foreign token at once. */
const badBoth = { ...good, heading: '<b>{product}</b>' };

describe('judgeDraft · T1.1 and T1.4 (E, C, K), in their order', () => {
  it.each([
    ['⊤ ⊤ ⊤', 'ORDER_CONFIRMED', good, 'TEMPLATE_VALID'],
    ['⊤ ⊤ ⊥', 'ORDER_CONFIRMED', badTokens, 'TEMPLATE_TOKENS_INVALID'],
    ['⊤ ⊥ ⊤', 'ORDER_CONFIRMED', badContent, 'TEMPLATE_CONTENT_INVALID'],
    ['⊤ ⊥ ⊥', 'ORDER_CONFIRMED', badBoth, 'TEMPLATE_CONTENT_INVALID'],
    ['⊥ ⊤ ⊤', 'PASSWORD_RESET', good, 'TEMPLATE_LOCKED'],
    ['⊥ ⊤ ⊥', 'SIGN_IN_CODE', badTokens, 'TEMPLATE_LOCKED'],
    ['⊥ ⊥ ⊤', 'TOTP_ENABLED', badContent, 'TEMPLATE_LOCKED'],
    ['⊥ ⊥ ⊥', 'CAMPAIGN_EMAIL', badBoth, 'TEMPLATE_LOCKED'],
  ])('E C K = %s on %s gives %s', (_row, kind, draft, code) => {
    expect(judgeDraft(kind, 'es-MX', draft).code).toBe(code);
  });

  it('gives back the words of a valid draft as they came', () => {
    expect(judgeDraft('ORDER_CONFIRMED', 'en', good)).toEqual({
      code: 'TEMPLATE_VALID',
      words: good,
    });
  });

  it.each([
    ['a link', { ...good, paragraphs: ['Mira https://x.test {order}'] }],
    ['a bare site', { ...good, paragraphs: ['Mira www.x.test'] }],
    ['a mailto', { ...good, paragraphs: ['mailto:ana'] }],
    ['a hand-written address', { ...good, paragraphs: ['ana@x.test'] }],
    ['a line break in the subject', { ...good, subject: 'A {order}\nBcc: x' }],
    ['an empty heading', { ...good, heading: '   ' }],
    ['a subject too long', { ...good, subject: `{order}${'a'.repeat(160)}` }],
    ['a paragraph too long', { ...good, paragraphs: ['a'.repeat(601)] }],
    ['no paragraph', { ...good, paragraphs: [] }],
    ['seven paragraphs', { ...good, paragraphs: Array(7).fill('Hola') }],
    ['a paragraph that is not text', { ...good, paragraphs: [7] }],
    ['paragraphs that are not a list', { ...good, paragraphs: 'Hola' }],
    ['a missing field', { subject: good.subject, paragraphs: good.paragraphs }],
    ['a field of its own', { ...good, button: 'Comprar' }],
    ['a list', [good]],
    ['nothing', null],
    ['a string', 'Hola'],
  ])('refuses %s as TEMPLATE_CONTENT_INVALID (C)', (_case, draft) => {
    expect(judgeDraft('ORDER_CONFIRMED', 'es-MX', draft).code).toBe(
      'TEMPLATE_CONTENT_INVALID'
    );
  });

  it.each([
    ['a required token missing', { ...good, subject: 'Tu pedido' }],
    ['a token of another kind', { ...good, subject: '{order} {roles}' }],
    ['a lone brace', { ...good, subject: '{order} {' }],
    ['an empty token', { ...good, subject: '{order} {}' }],
  ])('refuses %s as TEMPLATE_TOKENS_INVALID (K)', (_case, draft) => {
    expect(judgeDraft('ORDER_CONFIRMED', 'es-MX', draft).code).toBe(
      'TEMPLATE_TOKENS_INVALID'
    );
  });

  it('asks a shipped mail for its order, carrier and tracking number', () => {
    const shipped = {
      subject: 'Va en camino {order}',
      heading: 'En camino',
      paragraphs: ['Con {carrier}.'],
    };
    expect(judgeDraft('ORDER_SHIPPED', 'en', shipped).code).toBe(
      'TEMPLATE_TOKENS_INVALID'
    );
    shipped.paragraphs = ['Con {carrier}, guía {tracking}.'];
    expect(judgeDraft('ORDER_SHIPPED', 'en', shipped).code).toBe(
      'TEMPLATE_VALID'
    );
  });

  it('lets the invitation change only its welcome, keeping its subject and heading', () => {
    const welcome = { paragraphs: ['Bienvenida al equipo como {roles}.'] };
    expect(judgeDraft('STAFF_INVITED', 'es-MX', welcome)).toEqual({
      code: 'TEMPLATE_VALID',
      words: {
        subject: DEFAULT_WORDS.STAFF_INVITED['es-MX'].subject,
        heading: DEFAULT_WORDS.STAFF_INVITED['es-MX'].heading,
        paragraphs: welcome.paragraphs,
      },
    });
    for (const draft of [
      { ...welcome, subject: 'Otro asunto' },
      { ...welcome, heading: 'Otro título' },
      { paragraphs: [...welcome.paragraphs, 'Otro párrafo.'] },
    ]) {
      expect(judgeDraft('STAFF_INVITED', 'es-MX', draft).code).toBe(
        'TEMPLATE_CONTENT_INVALID'
      );
    }
    expect(
      judgeDraft('STAFF_INVITED', 'es-MX', { paragraphs: ['Bienvenida.'] }).code
    ).toBe('TEMPLATE_TOKENS_INVALID');
  });

  it('passes every default word of the 11 kinds in both languages', () => {
    for (const kind of Object.keys(EDITABLE_RULES)) {
      for (const locale of ['es-MX', 'en'] as const) {
        const words = DEFAULT_WORDS[kind as keyof typeof DEFAULT_WORDS][locale];
        const draft =
          kind === 'STAFF_INVITED' ? { paragraphs: words.paragraphs } : words;
        expect(judgeDraft(kind, locale, draft).code).toBe('TEMPLATE_VALID');
      }
    }
  });
});

describe('tokens', () => {
  it('replaces each token once and never reads a value again for tokens', () => {
    expect(
      wordsOf(
        'ORDER_CONFIRMED',
        'en',
        { name: '{order}', order: 'YEK-1' },
        { heading: '{name} · {order} · {support}' }
      ).heading
    ).toBe(`{order} · YEK-1 · ${SUPPORT_EMAIL}`);
  });

  it('leaves a token without a value as written', () => {
    expect(
      wordsOf('ORDER_SHIPPED', 'en', { name: 'Ana', order: 'YEK-1' })
        .paragraphs[0]
    ).toContain('{carrier}');
  });

  it('resolves the store’s words or the default ones', () => {
    expect(wordsOf('INVOICE_DELIVERED', 'en', { order: 'YEK-1' }).subject).toBe(
      'Your invoice for order YEK-1'
    );
    expect(
      wordsOf(
        'INVOICE_DELIVERED',
        'en',
        { order: 'YEK-1' },
        { heading: 'Here it is: {order}' }
      )
    ).toMatchObject({
      subject: 'Your invoice for order YEK-1',
      heading: 'Here it is: YEK-1',
    });
  });

  it('knows which kinds may be rewritten', () => {
    expect(isEditableKind('ORDER_SHIPPED')).toBe(true);
    expect(isEditableKind('PASSWORD_RESET')).toBe(false);
    expect(isEditableKind('NOT_A_KIND')).toBe(false);
  });
});

/** A database whose `mail_templates` answers `rows`, or fails. */
const tableWith = (rows: unknown[] | Error) => {
  const query = vi.fn(async () => {
    if (rows instanceof Error) throw rows;
    return rows;
  });
  return { db: { query } as unknown as Db, query };
};

/** A saved row of an order mail. */
const stored = (over: Record<string, unknown> = {}) => ({
  locale: 'es-MX',
  subject: good.subject,
  heading: good.heading,
  paragraphs_json: JSON.stringify(good.paragraphs),
  ...over,
});

describe('readStoredOverrides · T1.2 (D, V)', () => {
  it('⊤ ⊤ CUSTOM_TEMPLATE_APPLIED: a valid row is used and nothing is logged', async () => {
    const { db } = tableWith([stored()]);
    const log = { warn: vi.fn() };
    expect(await readStoredOverrides(db, 'ORDER_CONFIRMED', log)).toEqual({
      'es-MX': good,
    });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('⊤ ⊥ FALLBACK_INVALID_OVERRIDE: a row the gate refuses is dropped and logged', async () => {
    const { db } = tableWith([
      stored({ heading: '<b>Hola</b>' }),
      stored({ locale: 'en', paragraphs_json: 'not json' }),
      stored({ locale: 'fr' }),
    ]);
    const log = { warn: vi.fn() };
    expect(await readStoredOverrides(db, 'ORDER_CONFIRMED', log)).toEqual({});
    expect(log.warn).toHaveBeenCalledTimes(3);
    expect(log.warn).toHaveBeenCalledWith(
      {
        eventType: 'ORDER_CONFIRMED',
        locale: 'es-MX',
        reason: 'FALLBACK_INVALID_OVERRIDE',
      },
      'mail_template.fallback_default'
    );
  });

  it('⊥ ⊤ USE_CODE_DEFAULT: with no row the defaults are sent, quietly', async () => {
    const { db } = tableWith([]);
    const log = { warn: vi.fn() };
    expect(await readStoredOverrides(db, 'ORDER_CONFIRMED', log)).toEqual({});
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('⊥ ⊥ USE_CODE_DEFAULT: a database that fails sends the defaults and is logged', async () => {
    const { db } = tableWith(new Error('gone'));
    const log = { warn: vi.fn() };
    expect(await readStoredOverrides(db, 'ORDER_CONFIRMED', log)).toEqual({});
    expect(log.warn).toHaveBeenCalledWith(
      { eventType: 'ORDER_CONFIRMED', reason: 'FALLBACK_READ_FAILED' },
      'mail_template.fallback_default'
    );
  });

  it('never reads the table for a locked kind', async () => {
    const { db, query } = tableWith([stored()]);
    expect(
      await readStoredOverrides(db, 'PASSWORD_RESET', { warn: vi.fn() })
    ).toEqual({});
    expect(query).not.toHaveBeenCalled();
  });

  it('judges a saved invitation by its welcome alone', () => {
    expect(
      judgeStored('STAFF_INVITED', 'en', {
        subject: 'anything',
        heading: 'anything',
        paragraphs_json: '["Welcome as {roles}."]',
      }).code
    ).toBe('TEMPLATE_VALID');
  });
});
