/**
 * FC 088 evidence of the one-click unsubscribe (T1.3 in order K → S → F, T2.3): no session, the
 * token from the query (RFC 8058 clients), a form or JSON, a GET that never unsubscribes, consent
 * turned off and audited, and 30 requests a minute per address.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import {
  issueStockAlertToken,
  issueUnsubscribeToken,
} from '../services/campaignTokens';
import type { Db, Transactional } from '../services/db';

const KEY = Buffer.alloc(32, 7);
const NOW = new Date('2026-12-04T18:00:00Z');
const ANA = 'c0000000-0000-4000-8000-000000000001';
const URL_PATH = '/v1/campaigns/unsubscribe';

const sql: { text: string; params: readonly unknown[] }[] = [];

const db: Db & Transactional = {
  async query<Row>(text: string, params: readonly unknown[] = []) {
    sql.push({ text, params });
    return (
      text.startsWith('SELECT id FROM users') ? [{ id: ANA }] : []
    ) as Row[];
  },
  ping: async () => undefined,
  transaction(work) {
    return work(this);
  },
  close: async () => undefined,
};

const ran = (start: string) => sql.filter(({ text }) => text.startsWith(start));

/** An app with identity configured, or without it. */
async function appWith(identity: boolean): Promise<FastifyInstance> {
  const app = await buildApp({
    config: loadConfig({
      DB_HOST: '127.0.0.1',
      DB_USER: 'root',
      DB_NAME: 'yekora_dev',
      ...(identity && {
        AUTH_SECRET: KEY.toString('base64'),
        TOTP_ENCRYPTION_KEY: KEY.toString('base64'),
      }),
    }),
    db,
    rate: async () => null,
    logger: false,
    now: () => NOW,
  });
  await app.ready();
  return app;
}

let app: FastifyInstance;
let unconfigured: FastifyInstance;

beforeAll(async () => {
  [app, unconfigured] = await Promise.all([appWith(true), appWith(false)]);
}, 30_000);

afterAll(async () => {
  await Promise.all([app.close(), unconfigured.close()]);
});

beforeEach(() => {
  sql.length = 0;
});

const token = issueUnsubscribeToken(KEY, ANA, NOW);
let address = 0;
/** Each test comes from its own address, so the rate limit counts only its own requests. */
const from = () => {
  address += 1;
  return `10.0.0.${address}`;
};

describe('the one-click unsubscribe (FC 088 T1.3)', () => {
  it('takes the token from the query of an RFC 8058 form post, and turns consent off', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${URL_PATH}?token=${token}`,
      remoteAddress: from(),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'List-Unsubscribe=One-Click',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ unsubscribed: true });
    expect(ran('INSERT INTO user_privacy_preferences')[0].params[0]).toBe(ANA);
    expect(JSON.stringify(ran('INSERT INTO audit_log')[0].params)).toContain(
      'MARKETING_UNSUBSCRIBED_ONE_CLICK'
    );
  });

  it('takes the token from a form or from JSON', async () => {
    const form = await app.inject({
      method: 'POST',
      url: URL_PATH,
      remoteAddress: from(),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: `token=${encodeURIComponent(token)}`,
    });
    expect(form.statusCode).toBe(200);
    const json = await app.inject({
      method: 'POST',
      url: URL_PATH,
      remoteAddress: from(),
      payload: { token },
    });
    expect(json.statusCode).toBe(200);
  });

  it('S, F: refuses a missing, forged or expired token without writing', async () => {
    const expired = issueUnsubscribeToken(
      KEY,
      ANA,
      new Date(NOW.getTime() - 91 * 24 * 60 * 60 * 1000)
    );
    for (const [payload, code] of [
      [undefined, 'UNSUBSCRIBE_TOKEN_INVALID'],
      [{ token: 1 }, 'UNSUBSCRIBE_TOKEN_INVALID'],
      [{ token: `${token.slice(0, -1)}A` }, 'UNSUBSCRIBE_TOKEN_INVALID'],
      [{ token: expired }, 'UNSUBSCRIBE_TOKEN_EXPIRED'],
    ] as const) {
      const res = await app.inject({
        method: 'POST',
        url: URL_PATH,
        remoteAddress: from(),
        ...(payload === undefined ? {} : { payload }),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().detail).toBe(code);
    }
    const twice = await app.inject({
      method: 'POST',
      url: `${URL_PATH}?token=${token}&token=${token}`,
      remoteAddress: from(),
    });
    expect(twice.json().detail).toBe('UNSUBSCRIBE_TOKEN_INVALID');
    expect(ran('INSERT')).toEqual([]);
  });

  it('K: answers 503 where AUTH_SECRET is not configured', async () => {
    const res = await unconfigured.inject({
      method: 'POST',
      url: `${URL_PATH}?token=${token}`,
      remoteAddress: from(),
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().detail).toBe('SERVICE_UNAVAILABLE');
  });

  it('never unsubscribes on a GET', async () => {
    const res = await app.inject({ url: `${URL_PATH}?token=${token}` });
    expect(res.statusCode).toBe(404);
    expect(ran('INSERT')).toEqual([]);
  });

  it('accepts no form anywhere else', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/cart/quote',
      remoteAddress: from(),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'a=1',
    });
    expect(res.statusCode).toBe(415);
  });

  it('allows 30 a minute per address', async () => {
    const remoteAddress = from();
    const answers = await Promise.all(
      Array.from({ length: 31 }, () =>
        app.inject({
          method: 'POST',
          url: `${URL_PATH}?token=${token}`,
          remoteAddress,
        })
      )
    );
    const codes = answers.map((res) => res.statusCode);
    expect(codes.filter((code) => code === 200)).toHaveLength(30);
    expect(codes.filter((code) => code === 429)).toHaveLength(1);
  });
});

describe('the one-click unsubscribe of the stock alerts (FC 093)', () => {
  const ALERTS = '/v1/stock-alerts/unsubscribe';
  const alertToken = issueStockAlertToken(KEY, ANA, NOW);

  it('removes every alert of the account named by its own token, with no session', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${ALERTS}?token=${alertToken}`,
      remoteAddress: from(),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'List-Unsubscribe=One-Click',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ unsubscribed: true });
    expect(ran('DELETE FROM stock_alerts')[0].params).toEqual([ANA]);
    expect(ran('UPDATE users SET marketing')).toEqual([]);
  });

  it('refuses a marketing token and the other way round', async () => {
    const wrong = await app.inject({
      method: 'POST',
      url: `${ALERTS}?token=${token}`,
      remoteAddress: from(),
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().detail).toBe('UNSUBSCRIBE_TOKEN_INVALID');
    const other = await app.inject({
      method: 'POST',
      url: `${URL_PATH}?token=${alertToken}`,
      remoteAddress: from(),
    });
    expect(other.statusCode).toBe(400);
    expect(ran('DELETE FROM stock_alerts')).toEqual([]);
  });

  it('answers 503 where identity is not configured', async () => {
    const res = await unconfigured.inject({
      method: 'POST',
      url: `${ALERTS}?token=${alertToken}`,
      remoteAddress: from(),
    });
    expect(res.statusCode).toBe(503);
  });
});
