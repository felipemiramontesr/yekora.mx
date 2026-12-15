/**
 * FC 088 F2 evidence of the campaigns client: each request reaches its path, the key of
 * idempotency travels with every write, each refusal is named by its code, and the public
 * unsubscribe posts the token without a session and reads its refusals as the page needs them.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  actOnCampaign,
  createCampaign,
  listCampaigns,
  previewAudience,
  readDeliverability,
  unsubscribeByToken,
  unsubscribeStockAlertsByToken,
} from './campaignsClient';

const answering = (status: number, body: unknown) =>
  vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify(body), { status })
  );

const CAMPAIGN = {
  id: 3,
  name: 'Temporada',
  subjectEs: 'Asunto',
  bodyEs: 'Cuerpo del correo',
  subjectEn: 'Subject',
  bodyEn: 'Mail body text',
  ctaLabelEs: null,
  ctaLabelEn: null,
  ctaUrl: null,
  targetTagId: null,
  targetSegment: null,
  status: 'DRAFT',
  recipientCount: 0,
  sentCount: 0,
  failedCount: 0,
  skippedOptOutCount: 0,
  createdAt: '2026-12-04T18:00:00.000Z',
  launchedAt: null,
};
const HEALTH = {
  domain: 'yekora.mx',
  ready: true,
  spf: { status: 'ok' },
  dkim: { status: 'ok', selectors: ['hostingermail-a'] },
  dmarc: { status: 'ok', policy: 'none' },
};
const DRAFT = {
  name: 'Temporada',
  subjectEs: 'Asunto',
  bodyEs: 'Cuerpo del correo',
  subjectEn: 'Subject',
  bodyEn: 'Mail body text',
};
const addressOf = (fetchImpl: ReturnType<typeof answering>) =>
  String(fetchImpl.mock.calls[0][0]).replace(/^https?:\/\/[^/]+/, '');
const initOf = (fetchImpl: ReturnType<typeof answering>) =>
  fetchImpl.mock.calls[0][1] as RequestInit & {
    headers: Record<string, string>;
  };

afterEach(() => vi.unstubAllGlobals());

describe('the reads of the console', () => {
  it('asks for a page of campaigns, with the cursor only when given', async () => {
    const first = answering(200, {
      items: [CAMPAIGN],
      nextCursor: null,
      hasMore: false,
      limit: 50,
    });
    expect((await listCampaigns(undefined, first)).ok).toBe(true);
    expect(addressOf(first)).toBe('/v1/admin/campaigns');
    const next = answering(200, {
      items: [],
      nextCursor: null,
      hasMore: false,
      limit: 50,
    });
    await listCampaigns({ cursor: 'abc' }, next);
    expect(addressOf(next)).toBe('/v1/admin/campaigns?cursor=abc');
    expect(initOf(next).credentials).toBe('include');
    // FC 105 F2: the language goes only with words to look for.
    const searched = answering(200, {
      items: [],
      nextCursor: null,
      hasMore: false,
      limit: 50,
    });
    await listCampaigns({ q: 'verano', lang: 'es-MX' }, searched);
    expect(addressOf(searched)).toBe('/v1/admin/campaigns?q=verano&lang=es-MX');
    const bare = answering(200, {
      items: [],
      nextCursor: null,
      hasMore: false,
      limit: 50,
    });
    await listCampaigns({ lang: 'es-MX' }, bare);
    expect(addressOf(bare)).toBe('/v1/admin/campaigns');
  });

  it('reads the health of the sending domain', async () => {
    const fetchImpl = answering(200, HEALTH);
    expect(await readDeliverability(fetchImpl)).toEqual({
      ok: true,
      data: HEALTH,
    });
    expect(addressOf(fetchImpl)).toBe('/v1/admin/campaigns/deliverability');
  });

  it('estimates the audience with a POST that carries the target', async () => {
    const fetchImpl = answering(200, { eligibleCount: 12 });
    const result = await previewAudience(
      { targetTagId: 4, targetSegment: 'VIP' },
      fetchImpl
    );
    expect(result).toEqual({ ok: true, data: { eligibleCount: 12 } });
    expect(addressOf(fetchImpl)).toBe('/v1/admin/campaigns/audience-preview');
    expect(JSON.parse(String(initOf(fetchImpl).body))).toEqual({
      targetTagId: 4,
      targetSegment: 'VIP',
    });
    await previewAudience({});
  });
});

describe('the writes of the console', () => {
  it('saves a draft with the key it is given, and draws one when none is', async () => {
    const fetchImpl = answering(201, CAMPAIGN);
    expect((await createCampaign(DRAFT, 'key-1', fetchImpl)).ok).toBe(true);
    expect(addressOf(fetchImpl)).toBe('/v1/admin/campaigns');
    expect(initOf(fetchImpl).method).toBe('POST');
    expect(initOf(fetchImpl).headers['Idempotency-Key']).toBe('key-1');
    const drawn = answering(201, CAMPAIGN);
    vi.stubGlobal('fetch', drawn);
    await createCampaign(DRAFT);
    expect(initOf(drawn).headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it.each(['launch', 'cancel'] as const)(
    '%s is a POST without a body on its own path',
    async (action) => {
      const fetchImpl = answering(200, { ...CAMPAIGN, status: 'QUEUED' });
      await actOnCampaign(3, action, 'key-2', fetchImpl);
      expect(addressOf(fetchImpl)).toBe(`/v1/admin/campaigns/3/${action}`);
      expect(initOf(fetchImpl).body).toBe('{}');
      expect(initOf(fetchImpl).headers['Idempotency-Key']).toBe('key-2');
    }
  );

  it('draws a key for an action when none is given', async () => {
    const drawn = answering(200, CAMPAIGN);
    vi.stubGlobal('fetch', drawn);
    await actOnCampaign(3, 'cancel');
    expect(initOf(drawn).headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it.each([
    [409, 'CAMPAIGN_DAILY_QUOTA', 'CAMPAIGN_DAILY_QUOTA'],
    [409, 'CAMPAIGN_AUDIENCE_OUT_OF_RANGE', 'CAMPAIGN_AUDIENCE_OUT_OF_RANGE'],
    [503, 'MAIL_UNAVAILABLE', 'MAIL_UNAVAILABLE'],
    [429, 'RATE_LIMITED', 'rate_limited'],
    [500, 'SOMETHING_ELSE', 'unknown'],
  ])('names a %i %s as %s', async (status, detail, reason) => {
    const fetchImpl = answering(status, { detail });
    expect(await actOnCampaign(3, 'launch', 'key-3', fetchImpl)).toEqual({
      ok: false,
      reason,
    });
  });
});

describe('the public unsubscribe (T0.2)', () => {
  it('posts the token without credentials and confirms', async () => {
    const fetchImpl = answering(200, { unsubscribed: true });
    expect(await unsubscribeByToken('v1.token', fetchImpl)).toEqual({
      ok: true,
    });
    expect(addressOf(fetchImpl)).toBe('/v1/campaigns/unsubscribe');
    expect(initOf(fetchImpl).method).toBe('POST');
    expect(initOf(fetchImpl).credentials).toBe('omit');
    expect(JSON.parse(String(initOf(fetchImpl).body))).toEqual({
      token: 'v1.token',
    });
  });

  it.each([
    [400, { detail: 'UNSUBSCRIBE_TOKEN_EXPIRED' }, 'invalid_token'],
    [400, { detail: 'UNSUBSCRIBE_TOKEN_INVALID' }, 'invalid_token'],
    [429, {}, 'unavailable'],
    [503, { detail: 'SERVICE_UNAVAILABLE' }, 'unavailable'],
    [200, { unsubscribed: false }, 'invalid'],
  ])('reads a %i as %s', async (status, body, reason) => {
    expect(await unsubscribeByToken('t', answering(status, body))).toEqual({
      ok: false,
      reason: reason,
    });
  });

  it('removes the stock alerts with the token of their own mail (FC 093)', async () => {
    const fetchImpl = answering(200, { unsubscribed: true });
    expect(await unsubscribeStockAlertsByToken('sa1.token', fetchImpl)).toEqual(
      {
        ok: true,
      }
    );
    expect(addressOf(fetchImpl)).toBe('/v1/stock-alerts/unsubscribe');
    expect(initOf(fetchImpl).credentials).toBe('omit');
    expect(
      await unsubscribeStockAlertsByToken('x', answering(400, {}))
    ).toEqual({ ok: false, reason: 'invalid_token' });
  });

  it('reads no answer as offline, and uses fetch by default', async () => {
    const offline = vi.fn<typeof fetch>(async () => {
      throw new TypeError('network');
    });
    expect(await unsubscribeByToken('t', offline)).toEqual({
      ok: false,
      reason: 'offline',
    });
    vi.stubGlobal('fetch', answering(200, { unsubscribed: true }));
    expect(await unsubscribeByToken('t')).toEqual({ ok: true });
  });
});
