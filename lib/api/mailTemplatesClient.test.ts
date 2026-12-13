/**
 * FC 102 F0 evidence of the mail panel's client: it reads the list with the session, checks the
 * answer against the contract and names each refusal by its code.
 */
import { describe, expect, it, vi } from 'vitest';
import { listMailTemplates } from './mailTemplatesClient';

const TEMPLATE = {
  eventType: 'ORDER_CONFIRMED',
  locale: 'es-MX',
  category: 'buyer',
  editable: true,
  editableFields: ['subject', 'heading', 'paragraphs'],
  allowedTokens: ['name', 'order', 'support'],
  requiredTokens: ['order'],
  source: 'default',
  version: 0,
  updatedAt: null,
  updatedByName: null,
  subject: 'Confirmamos tu pedido',
  heading: 'Gracias por tu compra',
  paragraphs: ['Hola.'],
  preview: { html: '<html lang="es-MX"></html>', text: 'Hola.' },
};

const answering = (status: number, body?: unknown) =>
  vi.fn<typeof fetch>(
    async () =>
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
      })
  );

describe('listMailTemplates', () => {
  it('reads the list with the session and nothing else', async () => {
    const fetchImpl = answering(200, { templates: [TEMPLATE] });
    expect(await listMailTemplates(fetchImpl)).toEqual({
      ok: true,
      data: { templates: [TEMPLATE] },
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/admin/mail/templates');
    expect(init?.credentials).toBe('include');
    expect(init?.method ?? 'GET').toBe('GET');
  });

  it('names a refusal by its code and an answer outside the contract as unknown', async () => {
    expect(
      await listMailTemplates(
        answering(403, { status: 403, detail: 'SECOND_FACTOR_REQUIRED' })
      )
    ).toEqual({ ok: false, reason: 'SECOND_FACTOR_REQUIRED' });
    const odd = await listMailTemplates(answering(200, { templates: 'x' }));
    expect(odd.ok).toBe(false);
  });
});
