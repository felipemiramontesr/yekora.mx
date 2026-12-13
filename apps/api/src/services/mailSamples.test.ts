import { describe, expect, it, vi } from 'vitest';
import type { Db } from './db';

/** When set, the renderer asks the sample database something it has no answer for. */
const stray = vi.hoisted(() => ({ on: false }));

vi.mock('./mailRender', async (original) => {
  const actual = await original<typeof import('./mailRender')>();
  return {
    ...actual,
    renderMailParts: async (
      db: Db,
      ...rest: Parameters<typeof actual.renderMailParts> extends [
        unknown,
        ...infer R,
      ]
        ? R
        : never
    ) => {
      if (stray.on) await db.query('SELECT nothing FROM nowhere');
      return actual.renderMailParts(db, ...rest);
    },
  };
});

const { renderSample } = await import('./mailSamples');

/** The address of every sample (RFC 2606). */
const SAMPLE_RECIPIENT = 'ana.lopez@example.test';

describe('renderSample (FC 102 F0)', () => {
  it('returns the message and the words it was written with', async () => {
    const { message, words } = await renderSample('ORDER_CONFIRMED', 'es-MX');
    expect(message.to).toBe(SAMPLE_RECIPIENT);
    expect(message.subject).toBe(words.subject);
    expect(words.heading).toBe('Gracias por tu compra');
    expect(words.paragraphs.length).toBeGreaterThan(0);
    for (const paragraph of words.paragraphs) {
      expect(message.text).toContain(paragraph);
    }
  });

  it('puts the words of an override in place of the code’s and keeps the fixed parts', async () => {
    const plain = await renderSample('ORDER_SHIPPED', 'en');
    const custom = await renderSample('ORDER_SHIPPED', 'en', {
      subject: 'On its way',
      heading: 'Packed and gone',
      paragraphs: ['It left today.'],
    });
    expect(custom.words).toEqual({
      subject: 'On its way',
      heading: 'Packed and gone',
      paragraphs: ['It left today.'],
    });
    expect(custom.message.subject).toBe('On its way');
    expect(custom.message.html).toContain('Packed and gone');
    expect(custom.message.text).not.toContain(plain.words.paragraphs[0]);
    // The button, the order summary and the footer are the code's.
    expect(custom.message.text).toContain('Track my shipment');
    expect(custom.message.text).toContain('YEK-2026-000123');
  });

  it('keeps every field the override leaves out', async () => {
    const plain = await renderSample('INVOICE_DELIVERED', 'es-MX');
    const custom = await renderSample('INVOICE_DELIVERED', 'es-MX', {
      heading: 'Aquí está tu factura',
    });
    expect(custom.words).toEqual({
      ...plain.words,
      heading: 'Aquí está tu factura',
    });
    expect(custom.message.attachments).toHaveLength(2);
  });

  it('resolves the tokens of an override with the values of the message (FC 102 F1)', async () => {
    const custom = await renderSample('ORDER_SHIPPED', 'es-MX', {
      paragraphs: ['{name}, tu pedido {order} va con {carrier}: {tracking}.'],
    });
    expect(custom.words.paragraphs[0]).toMatch(
      /^Ana López, tu pedido YEK-2026-000123 va con /
    );
    expect(custom.words.paragraphs[0]).not.toContain('{');
  });

  it('applies an override to the alerts and only to the welcome of the invitation', async () => {
    const alert = await renderSample('STOCK_BACK_IN_STOCK', 'en', {
      paragraphs: ['Back again.'],
    });
    expect(alert.words.paragraphs).toEqual(['Back again.']);
    expect(alert.message.headers?.['List-Unsubscribe-Post']).toBe(
      'List-Unsubscribe=One-Click'
    );
    const plain = await renderSample('STAFF_INVITED', 'es-MX');
    const invite = await renderSample('STAFF_INVITED', 'es-MX', {
      subject: 'Otro asunto',
      paragraphs: ['Bienvenida, {roles}.'],
    });
    expect(invite.words.subject).toBe(plain.words.subject);
    expect(invite.words.paragraphs[0]).toMatch(/^Bienvenida, \S/);
    expect(invite.words.paragraphs.slice(1)).toEqual(
      plain.words.paragraphs.slice(1)
    );
    expect(invite.message.text).toContain('Elegir mi contraseña');
  });

  it('keeps the code’s words for a locked kind whatever the override says', async () => {
    const plain = await renderSample('PASSWORD_CHANGED', 'en');
    const custom = await renderSample('PASSWORD_CHANGED', 'en', {
      subject: 'Changed',
    });
    expect(custom.words).toEqual(plain.words);
  });

  it('gives a campaign its subject as heading and its body as paragraphs', async () => {
    const { message, words } = await renderSample('CAMPAIGN_EMAIL', 'en');
    expect(words).toEqual({
      subject: 'New harnesses for the season',
      heading: 'New harnesses for the season',
      paragraphs: [
        'The alpine harnesses of the season arrived.',
        'Check sizes and stock in the store.',
      ],
    });
    expect(message.headers?.['List-Unsubscribe']).toMatch(/campaigns/);
  });

  it('refuses a statement it has no made-up answer for', async () => {
    stray.on = true;
    try {
      await expect(renderSample('PASSWORD_CHANGED', 'en')).rejects.toThrow(
        'No sample for: SELECT nothing FROM nowhere'
      );
    } finally {
      stray.on = false;
    }
  });
});
