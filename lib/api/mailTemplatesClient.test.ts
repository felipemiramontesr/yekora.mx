/**
 * FC 102 evidence of the mail panel's client: it reads the list, previews, saves, restores and
 * sends a test with the session, checks each answer against the contract and names each refusal by its code.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  listMailTemplates,
  previewMailTemplate,
  resetMailTemplate,
  saveMailTemplate,
  testSendMailTemplate,
} from './mailTemplatesClient';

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

const DRAFT = {
  subject: 'Tu pedido {order}',
  heading: 'Gracias',
  paragraphs: ['Hola, {name}.'],
};

describe('the writes of the panel (FC 102 F1)', () => {
  it('previews a draft without an Idempotency-Key', async () => {
    const preview = {
      subject: 'Tu pedido YEK-1',
      html: '<p></p>',
      text: 'Hola',
    };
    const fetchImpl = answering(200, preview);
    expect(
      await previewMailTemplate('ORDER_CONFIRMED', 'es-MX', DRAFT, fetchImpl)
    ).toEqual({ ok: true, data: preview });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      'https://apiv1.yekora.mx/v1/admin/mail/templates/ORDER_CONFIRMED/es-MX/preview'
    );
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify(DRAFT));
    expect(init?.headers).not.toHaveProperty('Idempotency-Key');
  });

  it('saves by PUT with its key and names a refusal of the gate', async () => {
    const fetchImpl = answering(200, { template: TEMPLATE });
    expect(
      await saveMailTemplate('ORDER_CONFIRMED', 'en', DRAFT, 'k-1', fetchImpl)
    ).toEqual({ ok: true, data: { template: TEMPLATE } });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      'https://apiv1.yekora.mx/v1/admin/mail/templates/ORDER_CONFIRMED/en'
    );
    expect(init?.method).toBe('PUT');
    expect(init?.headers).toMatchObject({ 'Idempotency-Key': 'k-1' });
    expect(
      await saveMailTemplate(
        'ORDER_CONFIRMED',
        'en',
        DRAFT,
        undefined,
        answering(400, { status: 400, detail: 'TEMPLATE_TOKENS_INVALID' })
      )
    ).toEqual({ ok: false, reason: 'TEMPLATE_TOKENS_INVALID' });
  });

  it('restores by POST …/reset with its key', async () => {
    const fetchImpl = answering(200, { template: TEMPLATE });
    expect(
      await resetMailTemplate('ORDER_CONFIRMED', 'en', 'k-2', fetchImpl)
    ).toEqual({ ok: true, data: { template: TEMPLATE } });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      'https://apiv1.yekora.mx/v1/admin/mail/templates/ORDER_CONFIRMED/en/reset'
    );
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({ 'Idempotency-Key': 'k-2' });
    expect(
      await resetMailTemplate(
        'TOTP_ENABLED',
        'en',
        undefined,
        answering(403, { status: 403, detail: 'TEMPLATE_LOCKED' })
      )
    ).toEqual({ ok: false, reason: 'TEMPLATE_LOCKED' });
  });
});

describe('the test of the panel (FC 102 F2, T1.3)', () => {
  it('queues by POST …/test-send with its key and names no address', async () => {
    const fetchImpl = answering(202, { code: 'TEST_MAIL_QUEUED' });
    expect(
      await testSendMailTemplate('TOTP_ENABLED', 'en', 'k-3', fetchImpl)
    ).toEqual({ ok: true, data: { code: 'TEST_MAIL_QUEUED' } });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      'https://apiv1.yekora.mx/v1/admin/mail/templates/TOTP_ENABLED/en/test-send'
    );
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('include');
    expect(init?.headers).toMatchObject({ 'Idempotency-Key': 'k-3' });
    expect(init?.body).toBe('{}');
  });

  it('tells its own hourly limit from the general one, and names the other refusals', async () => {
    const limited = (detail?: string) =>
      testSendMailTemplate(
        'ORDER_CONFIRMED',
        'es-MX',
        undefined,
        answering(429, { status: 429, detail })
      );
    expect(await limited('TEST_MAIL_RATE_LIMITED')).toEqual({
      ok: false,
      reason: 'TEST_MAIL_RATE_LIMITED',
    });
    expect(await limited()).toEqual({ ok: false, reason: 'rate_limited' });
    expect(
      await testSendMailTemplate(
        'NOPE',
        'en',
        undefined,
        answering(404, { status: 404, detail: 'TEMPLATE_NOT_FOUND' })
      )
    ).toEqual({ ok: false, reason: 'TEMPLATE_NOT_FOUND' });
    expect(
      await testSendMailTemplate(
        'ORDER_CONFIRMED',
        'en',
        undefined,
        answering(400)
      )
    ).toEqual({ ok: false, reason: 'unknown' });
  });
});
