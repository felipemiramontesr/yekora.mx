/**
 * FC 088 evidence of the campaign service in memory: the gates of a draft (T1.1), of a launch in
 * the order M → E → D → A → Q under the shared lock (T1.2), of a cancellation (T1.4), the audience
 * by tag and by segment up to one past 500 (T2.1), the unsubscribe (T1.3), and how a delivery is
 * checked before it leaves and closed after (T2.2). The statements on real SQL are proved in
 * db.integration.test.ts.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  campaignMailOf,
  cancelCampaign,
  closeDelivery,
  createDraft,
  launchCampaign,
  listCampaigns,
  previewAudience,
  unsubscribe,
} from './campaigns';
import type { Db } from './db';

const NOW = new Date('2026-12-04T18:00:00Z');
const ACTOR = {
  userId: 'a0000000-0000-4000-8000-000000000001',
  ip: '127.0.0.1',
};
const ANA = 'c0000000-0000-4000-8000-000000000001';
const BETO = 'c0000000-0000-4000-8000-000000000002';

/** A stored campaign, in the state a test needs. */
const stored = (over: Record<string, unknown> = {}) => ({
  id: 9,
  name: 'Diciembre',
  subject_es: 'Hola',
  body_es: 'Cuerpo en español',
  subject_en: 'Hello',
  body_en: 'Body in English',
  cta_label_es: null,
  cta_label_en: null,
  cta_url: null,
  target_tag_id: null,
  target_segment: null,
  status: 'DRAFT',
  recipient_count: 0,
  sent_count: 0,
  failed_count: 0,
  skipped_opt_out_count: 0,
  created_at: NOW,
  launched_at: null,
  ...over,
});

const state = {
  campaign: stored() as ReturnType<typeof stored> | undefined,
  audience: [ANA, BETO],
  orders: [] as { user_id: string; order_count: number; gross: number }[],
  used: 0,
  tagActive: true,
  account: true,
  mail: undefined as Record<string, unknown> | undefined,
  marked: 1,
  left: [] as { id: number }[],
};

const sql: { text: string; params: readonly unknown[] }[] = [];

/** A row, or none. */
const rows = <T>(row: T | undefined) => (row === undefined ? [] : [row]);

/** What answers each statement, by how it starts. */
const HANDLERS: [
  string,
  (text: string, params: readonly unknown[]) => unknown,
][] = [
  [
    'SELECT id, name, subject_es',
    // A list asks for one row more than its page: answer two, so a page of one has more.
    (text) =>
      state.campaign && text.endsWith('LIMIT ?')
        ? [state.campaign, { ...state.campaign, id: 8 }]
        : rows(state.campaign),
  ],
  [
    'SELECT u.id FROM users u JOIN',
    (_text, params) =>
      state.audience.slice(0, Number(params[2])).map((id) => ({ id })),
  ],
  [
    'SELECT user_id, COUNT(*)',
    () => state.orders.map((row) => ({ ...row, last_order_at: NOW })),
  ],
  [
    'SELECT id FROM crm_tags',
    (_text, params) => (state.tagActive ? [{ id: params[0] }] : []),
  ],
  ['INSERT INTO email_campaigns', () => ({ insertId: 9 })],
  ['SELECT (SELECT COUNT(*)', () => [{ used: state.used }]],
  ['INSERT INTO outbox_events', () => ({ insertId: 40 })],
  [
    'SELECT id FROM users',
    (_text, params) => (state.account ? [{ id: params[0] }] : []),
  ],
  ['SELECT c.status AS campaign_status', () => rows(state.mail)],
  [
    'SELECT status FROM email_campaigns',
    () => rows(state.campaign && { status: state.campaign.status }),
  ],
  [
    'UPDATE email_campaign_deliveries SET status = ?',
    () => ({ affectedRows: state.marked }),
  ],
  ['SELECT id FROM email_campaign_deliveries', () => state.left],
];

/** The answer of one statement; one no handler knows reads nothing. */
function answer(text: string, params: readonly unknown[]): unknown {
  const handler = HANDLERS.find(([start]) => text.startsWith(start));
  return handler ? handler[1](text, params) : [];
}

const db = {
  async query(text: string, params: readonly unknown[] = []) {
    sql.push({ text, params });
    return answer(text, params);
  },
} as unknown as Db;

const ran = (start: string) => sql.filter(({ text }) => text.startsWith(start));

beforeEach(() => {
  sql.length = 0;
  Object.assign(state, {
    campaign: stored(),
    audience: [ANA, BETO],
    orders: [],
    used: 0,
    tagActive: true,
    account: true,
    mail: undefined,
    marked: 1,
    left: [],
  });
});

describe('the list of campaigns (T2.5)', () => {
  it('reads one page newest first and continues by cursor', async () => {
    const first = await listCampaigns(db, { limit: 1, cursor: null });
    expect(first.hasMore).toBe(true);
    expect(first.nextCursor).not.toBeNull();
    expect(first.items[0]).toMatchObject({
      id: 9,
      status: 'DRAFT',
      targetTagId: null,
      launchedAt: null,
    });
    expect(ran('SELECT id, name')[0].params).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      [''],
      [''],
      null,
      null,
      null,
      null,
      2,
    ]);
    state.campaign = stored({ target_tag_id: 4, launched_at: NOW });
    const next = await listCampaigns(db, {
      limit: 50,
      cursor: { t: NOW.toISOString(), i: 9 },
    });
    expect(next.items[0]).toMatchObject({
      targetTagId: 4,
      launchedAt: NOW.toISOString(),
    });
    expect(ran('SELECT id, name')[1].params.slice(11)).toEqual([9, 51]);
  });

  it('finds a campaign by its texts, its segment and its status in words (FC 105 F2)', async () => {
    await listCampaigns(db, {
      q: ' recurrente ',
      lang: 'es-MX',
      limit: 50,
      cursor: null,
    });
    await listCampaigns(db, { q: 'Cancelled', limit: 50, cursor: null });
    const [segment, status] = ran('SELECT id, name');
    expect(segment.params.slice(0, 8)).toEqual([
      '%recurrente%',
      '%recurrente%',
      '%recurrente%',
      '%recurrente%',
      '%recurrente%',
      '%recurrente%',
      ['REPEAT'],
      [''],
    ]);
    expect(status.params.slice(6, 8)).toEqual([[''], ['CANCELLED']]);
  });
});

describe('the audience (T2.1)', () => {
  it('counts the opted-in customers of a tag, at most one past 500', async () => {
    state.audience = Array.from({ length: 600 }, (_, i) => `u${i}`);
    expect(await previewAudience(db, { targetTagId: 4 })).toEqual({
      eligibleCount: 501,
    });
    expect(ran('SELECT u.id')[0].params).toEqual([4, 4, 501]);
  });

  it('measures every candidate first when a segment narrows it', async () => {
    state.orders = [{ user_id: BETO, order_count: 1, gross: 50_000 }];
    expect(await previewAudience(db, { targetSegment: 'NEW' })).toEqual({
      eligibleCount: 1,
    });
    expect(ran('SELECT u.id')[0].params).toEqual([null, null, 2 ** 31 - 1]);
    state.audience = [];
    expect(await previewAudience(db, { targetSegment: 'VIP' })).toEqual({
      eligibleCount: 0,
    });
  });
});

describe('a draft (T1.1)', () => {
  const draft = {
    name: 'Diciembre',
    subjectEs: 'Hola',
    bodyEs: 'Cuerpo en español',
    subjectEn: 'Hello',
    bodyEn: 'Body in English',
  };

  it('T: refuses a tag that is missing or retired, before writing', async () => {
    state.tagActive = false;
    expect(await createDraft(db, { ...draft, targetTagId: 4 }, ACTOR)).toBe(
      'CRM_TAG_NOT_FOUND'
    );
    expect(ran('INSERT')).toEqual([]);
  });

  it('stores the draft and audits its target, never its texts', async () => {
    const made = await createDraft(
      db,
      {
        ...draft,
        targetTagId: 4,
        targetSegment: 'VIP',
        ctaUrl: 'https://yekora.mx/catalogo/',
        ctaLabelEs: 'Ver',
        ctaLabelEn: 'See',
      },
      ACTOR
    );
    expect(made).toMatchObject({ id: 9, status: 'DRAFT' });
    expect(ran('INSERT INTO email_campaigns')[0].params).toEqual([
      'Diciembre',
      'Hola',
      'Cuerpo en español',
      'Hello',
      'Body in English',
      'Ver',
      'See',
      'https://yekora.mx/catalogo/',
      4,
      'VIP',
      ACTOR.userId,
    ]);
    const audit = JSON.stringify(ran('INSERT INTO audit_log')[0].params);
    expect(audit).toContain('CAMPAIGN_DRAFT_CREATED');
    expect(audit).not.toContain('Cuerpo');
  });

  it('stores a draft without tag, segment or button as nulls', async () => {
    await createDraft(db, draft, ACTOR);
    expect(ran('SELECT id FROM crm_tags')).toEqual([]);
    expect(ran('INSERT INTO email_campaigns')[0].params.slice(5, 10)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });
});

describe('a launch (T1.2: M → E → D → A → Q under the shared lock)', () => {
  const launch = (mailReady = true) =>
    launchCampaign(db, 9, ACTOR, { mailReady, now: NOW });

  it('takes the shared lock first, whatever the answer', async () => {
    expect(await launch(false)).toBe('MAIL_UNAVAILABLE');
    expect(sql[0].text).toBe(
      'SELECT id FROM email_campaigns ORDER BY id FOR UPDATE'
    );
    expect(sql).toHaveLength(1);
  });

  it('E, D: refuses a campaign that is missing or not a draft', async () => {
    state.campaign = undefined;
    expect(await launch()).toBe('CAMPAIGN_NOT_FOUND');
    state.campaign = stored({ status: 'QUEUED' });
    expect(await launch()).toBe('CAMPAIGN_STATUS_CONFLICT');
  });

  it('A: refuses an audience of none or of more than 500', async () => {
    state.audience = [];
    expect(await launch()).toBe('CAMPAIGN_AUDIENCE_OUT_OF_RANGE');
    state.audience = Array.from({ length: 501 }, (_, i) => `u${i}`);
    expect(await launch()).toBe('CAMPAIGN_AUDIENCE_OUT_OF_RANGE');
    expect(ran('INSERT')).toEqual([]);
  });

  it('Q: keeps 300 of the 1000 daily sends for order mail', async () => {
    state.used = 699;
    expect(await launch()).toBe('CAMPAIGN_DAILY_QUOTA');
    state.used = 2000;
    expect(await launch()).toBe('CAMPAIGN_DAILY_QUOTA');
    expect(ran('SELECT (SELECT COUNT(*)')[0].params).toEqual([
      new Date(NOW.getTime() - 24 * 60 * 60 * 1000),
    ]);
    expect(ran('INSERT')).toEqual([]);
  });

  it('queues one delivery and one outbox mail per recipient, then audits the count', async () => {
    state.used = 698;
    expect(await launch()).toMatchObject({ id: 9 });
    expect(ran('INSERT INTO email_campaign_deliveries')[0].params).toEqual([
      9,
      [ANA, BETO],
    ]);
    expect(ran('INSERT INTO outbox_events')[0].params).toEqual([9]);
    expect(ran('UPDATE email_campaign_deliveries d JOIN')[0].params).toEqual([
      40, 9,
    ]);
    expect(
      ran("UPDATE email_campaigns SET status = 'QUEUED'")[0].params
    ).toEqual([2, ACTOR.userId, NOW, 9]);
    const audit = JSON.stringify(ran('INSERT INTO audit_log')[0].params);
    expect(audit).toContain('CAMPAIGN_LAUNCHED');
    expect(audit).not.toContain(ANA);
  });
});

describe('a cancellation (T1.4: E → C under the shared lock)', () => {
  it('refuses a campaign that is missing, completed or cancelled, without writing', async () => {
    state.campaign = undefined;
    expect(await cancelCampaign(db, 9, ACTOR)).toBe('CAMPAIGN_NOT_FOUND');
    for (const status of ['COMPLETED', 'CANCELLED']) {
      state.campaign = stored({ status });
      expect(await cancelCampaign(db, 9, ACTOR)).toBe(
        'CAMPAIGN_STATUS_CONFLICT'
      );
    }
    expect(ran('UPDATE')).toEqual([]);
    expect(sql[0].text).toBe(
      'SELECT id FROM email_campaigns ORDER BY id FOR UPDATE'
    );
  });

  it.each(['DRAFT', 'QUEUED'])(
    'cancels a %s campaign and what it still had queued',
    async (status) => {
      state.campaign = stored({ status });
      expect(await cancelCampaign(db, 9, ACTOR)).toMatchObject({ id: 9 });
      expect(
        ran("UPDATE email_campaign_deliveries SET status = 'CANCELLED'")
      ).toHaveLength(1);
      expect(JSON.stringify(ran('INSERT INTO audit_log')[0].params)).toContain(
        'CAMPAIGN_CANCELLED'
      );
    }
  );
});

describe('the one-click unsubscribe (T1.3)', () => {
  it('turns consent off and audits without personal data', async () => {
    await unsubscribe(db, ANA, '127.0.0.1');
    expect(ran('INSERT INTO user_privacy_preferences')[0].params).toEqual([
      ANA,
      '127.0.0.1',
    ]);
    const audit = JSON.stringify(ran('INSERT INTO audit_log')[0].params);
    expect(audit).toContain('MARKETING_UNSUBSCRIBED_ONE_CLICK');
  });

  it('has nothing to turn off for an account that is gone', async () => {
    state.account = false;
    await unsubscribe(db, ANA, null);
    expect(ran('INSERT')).toEqual([]);
  });
});

describe('a delivery right before it leaves (T2.2)', () => {
  const event = { campaignId: 9, deliveryId: 3, userId: ANA };
  const row = (over: Record<string, unknown> = {}) => ({
    campaign_status: 'QUEUED',
    delivery_status: 'QUEUED',
    email: 'ana@x.test',
    preferred_locale: 'en',
    eligible: 1,
    subject_es: 'Hola',
    body_es: 'Cuerpo',
    subject_en: 'Hello',
    body_en: 'Body',
    cta_url: null,
    cta_label_es: null,
    cta_label_en: null,
    ...over,
  });

  it('is cancelled when the campaign or the delivery is no longer queued', async () => {
    expect(await campaignMailOf(db, event)).toBe('CANCELLED');
    state.mail = row({ campaign_status: 'CANCELLED' });
    expect(await campaignMailOf(db, event)).toBe('CANCELLED');
    state.mail = row({ delivery_status: 'CANCELLED' });
    expect(await campaignMailOf(db, event)).toBe('CANCELLED');
  });

  it('is skipped when the account is gone, inactive, staff or without consent', async () => {
    state.mail = row({ email: null, eligible: null });
    expect(await campaignMailOf(db, event)).toBe('SKIPPED_OPT_OUT');
    state.mail = row({ eligible: 0 });
    expect(await campaignMailOf(db, event)).toBe('SKIPPED_OPT_OUT');
  });

  it('is the mail to send otherwise, in Spanish when the account has no language', async () => {
    state.mail = row({ preferred_locale: null });
    expect(await campaignMailOf(db, event)).toMatchObject({
      to: 'ana@x.test',
      userId: ANA,
      preferredLocale: 'es-MX',
    });
  });
});

describe('closing a delivery (T2.2)', () => {
  const event = { campaignId: 9, deliveryId: 3, userId: ANA };

  it('locks the campaign, marks the delivery, counts it and completes the campaign', async () => {
    state.campaign = stored({ status: 'QUEUED' });
    await closeDelivery(db, event, 'SENT', NOW);
    expect(sql[0].text).toBe(
      'SELECT status FROM email_campaigns WHERE id = ? FOR UPDATE'
    );
    expect(ran('UPDATE email_campaign_deliveries')[0].params).toEqual([
      'SENT',
      NOW,
      3,
      9,
      'SENT',
    ]);
    expect(ran('UPDATE email_campaigns SET sent_count')[0].params).toEqual([
      'SENT',
      'SENT',
      'SENT',
      9,
    ]);
    expect(ran("UPDATE email_campaigns SET status = 'COMPLETED'")).toHaveLength(
      1
    );
  });

  it.each(['FAILED', 'SKIPPED_OPT_OUT'] as const)(
    'counts a %s delivery on its own counter',
    async (outcome) => {
      state.campaign = stored({ status: 'QUEUED' });
      state.left = [{ id: 4 }];
      await closeDelivery(db, event, outcome, NOW);
      expect(ran('UPDATE email_campaign_deliveries')[0].params[1]).toBeNull();
      expect(ran('UPDATE email_campaigns SET sent_count')[0].params).toEqual([
        outcome,
        outcome,
        outcome,
        9,
      ]);
      expect(ran("UPDATE email_campaigns SET status = 'COMPLETED'")).toEqual(
        []
      );
    }
  );

  it('counts nothing for a cancelled one or one already closed, and leaves a cancelled campaign', async () => {
    state.campaign = stored({ status: 'CANCELLED' });
    await closeDelivery(db, event, 'CANCELLED', NOW);
    state.marked = 0;
    await closeDelivery(db, event, 'SENT', NOW);
    state.campaign = undefined;
    await closeDelivery(db, event, 'FAILED', NOW);
    expect(ran('UPDATE email_campaigns')).toEqual([]);
    expect(ran('SELECT id FROM email_campaign_deliveries')).toEqual([]);
  });
});
