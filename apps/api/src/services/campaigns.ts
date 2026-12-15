/**
 * The e-mail campaigns (FC 088, K-49 part B): drafts, the estimate of their audience, their launch
 * through the outbox, their cancellation, the one-click unsubscribe and the closing of each
 * delivery the dispatcher sends.
 *
 * The audience is the CRM's customers (only role `customer`) who are active and opted in to
 * marketing e-mails, narrowed by a tag and by a segment, counted up to one past
 * {@link CAMPAIGN_MAX_AUDIENCE} (T2.1). The segment comes from the same metrics as the CRM's card,
 * so the console and the campaign never disagree on who is a VIP.
 *
 * A launch and a cancellation open with the same lock on every campaign, in id order (815_AN,
 * Enmienda 3): two launches never read the daily quota at once, and the second one reads it after
 * the first one's deliveries are committed. The quota keeps {@link TRANSACTIONAL_RESERVE} of the
 * mailbox's {@link SMTP_DAILY_LIMIT} for order and security mail (T1.2 Q).
 *
 * Every write checks before it writes, because a refusal is not rolled back by the idempotency
 * layer, and audits without the text of a campaign or any contact data.
 *
 * @module
 */
import {
  type Campaign,
  CAMPAIGN_MAX_AUDIENCE,
  type CampaignCreate,
  type CampaignTarget,
} from '../../../../lib/account/campaignTypes';
import { pageOf } from '../lib/keyset';
import { labelledSearchOf } from '../lib/searchLabels';
import { recordAudit } from './audit';
import { metricsOf } from './crm';
import type { Db, TxQuery } from './db';

/** Sends one Hostinger mailbox may make in 24 hours (813_AN). */
const SMTP_DAILY_LIMIT = 1000;

/** Sends of those 24 hours kept for order and security mail (813_AN). */
const TRANSACTIONAL_RESERVE = 300;

/** The window of the daily quota. */
const DAY_MS = 24 * 60 * 60 * 1000;

/** Why a write of the campaigns was refused. */
export type CampaignRefusal =
  | 'MAIL_UNAVAILABLE'
  | 'CAMPAIGN_NOT_FOUND'
  | 'CAMPAIGN_STATUS_CONFLICT'
  | 'CAMPAIGN_AUDIENCE_OUT_OF_RANGE'
  | 'CAMPAIGN_DAILY_QUOTA'
  | 'CRM_TAG_NOT_FOUND';

/** Who writes, for the audit. */
interface Actor {
  userId: string;
  ip: string | null;
}

/** A campaign as stored. */
interface StoredCampaign {
  id: number;
  name: string;
  subject_es: string;
  body_es: string;
  subject_en: string;
  body_en: string;
  cta_label_es: string | null;
  cta_label_en: string | null;
  cta_url: string | null;
  target_tag_id: number | null;
  target_segment: Campaign['targetSegment'];
  status: Campaign['status'];
  recipient_count: number;
  sent_count: number;
  failed_count: number;
  skipped_opt_out_count: number;
  created_at: Date;
  launched_at: Date | null;
}

const iso = (value: Date) => new Date(value).toISOString();

function campaignOf(row: StoredCampaign): Campaign {
  return {
    id: Number(row.id),
    name: row.name,
    subjectEs: row.subject_es,
    bodyEs: row.body_es,
    subjectEn: row.subject_en,
    bodyEn: row.body_en,
    ctaLabelEs: row.cta_label_es,
    ctaLabelEn: row.cta_label_en,
    ctaUrl: row.cta_url,
    targetTagId: row.target_tag_id === null ? null : Number(row.target_tag_id),
    targetSegment: row.target_segment,
    status: row.status,
    recipientCount: Number(row.recipient_count),
    sentCount: Number(row.sent_count),
    failedCount: Number(row.failed_count),
    skippedOptOutCount: Number(row.skipped_opt_out_count),
    createdAt: iso(row.created_at),
    launchedAt: row.launched_at === null ? null : iso(row.launched_at),
  };
}

/** Reads one campaign. */
async function readCampaign(
  db: Pick<Db, 'query'>,
  id: number
): Promise<StoredCampaign | undefined> {
  const [row] = await db.query<StoredCampaign>(
    'SELECT id, name, subject_es, body_es, subject_en, body_en, cta_label_es, cta_label_en, cta_url, target_tag_id, target_segment, status, recipient_count, sent_count, failed_count, skipped_opt_out_count, created_at, launched_at FROM email_campaigns WHERE id = ?',
    [id]
  );
  return row;
}

/**
 * One page of campaigns, newest first (T2.5: by cursor, no OFFSET). `q` finds the name, a subject
 * or a body in either language, and the segment and the status in words (FC 105 F2).
 *
 * @param db - Database port.
 * @param query - The search, page size and where the previous page ended.
 * @returns The page.
 */
export async function listCampaigns(
  db: Db,
  query: {
    q?: string;
    lang?: 'es-MX' | 'en';
    limit: number;
    cursor: { t: string; i: number } | null;
  }
) {
  const statuses = labelledSearchOf(
    query.q,
    query.lang,
    (words) => words.account.campaigns.statuses
  );
  const segments = labelledSearchOf(
    query.q,
    query.lang,
    (words) => words.account.crm.segments
  );
  const like = statuses?.pattern ?? null;
  const at = query.cursor === null ? null : new Date(query.cursor.t);
  const id = query.cursor?.i ?? null;
  const rows = await db.query<StoredCampaign>(
    String.raw`SELECT id, name, subject_es, body_es, subject_en, body_en, cta_label_es, cta_label_en, cta_url, target_tag_id, target_segment, status, recipient_count, sent_count, failed_count, skipped_opt_out_count, created_at, launched_at FROM email_campaigns WHERE (? IS NULL OR name LIKE ? ESCAPE '\\' OR subject_es LIKE ? ESCAPE '\\' OR subject_en LIKE ? ESCAPE '\\' OR body_es LIKE ? ESCAPE '\\' OR body_en LIKE ? ESCAPE '\\' OR target_segment IN (?) OR status IN (?)) AND (? IS NULL OR created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC, id DESC LIMIT ?`,
    [
      like,
      like,
      like,
      like,
      like,
      like,
      segments?.codes ?? [''],
      statuses?.codes ?? [''],
      at,
      at,
      at,
      id,
      query.limit + 1,
    ]
  );
  const { rows: page, ...rest } = pageOf(rows, query.limit, (row) => ({
    t: iso(row.created_at),
    i: Number(row.id),
  }));
  return { items: page.map(campaignOf), ...rest };
}

/**
 * The accounts a campaign would reach now (T2.1): active customers of the CRM with consent, of the
 * tag and the segment, at most one past the limit, so a count above it says "too many".
 *
 * @param db - Database port or the launch's transaction.
 * @param target - The tag and the segment, either optional.
 * @returns The ids, in id order.
 */
async function audienceOf(
  db: Pick<Db, 'query'>,
  target: CampaignTarget
): Promise<string[]> {
  const tag = target.targetTagId ?? null;
  const segment = target.targetSegment ?? null;
  // With a segment every candidate is measured first, so the limit cuts the segment, not the base.
  const rows = await db.query<{ id: string }>(
    `SELECT u.id FROM users u JOIN user_privacy_preferences p ON p.user_id = u.id AND p.marketing_opt_in = 1 WHERE u.is_active = 1 AND EXISTS (SELECT 1 FROM user_roles c WHERE c.user_id = u.id AND c.role_id = 'customer') AND NOT EXISTS (SELECT 1 FROM user_roles s WHERE s.user_id = u.id AND s.role_id <> 'customer') AND (? IS NULL OR EXISTS (SELECT 1 FROM customer_tag_links l WHERE l.user_id = u.id AND l.tag_id = ?)) ORDER BY u.id LIMIT ?`,
    [tag, tag, segment === null ? CAMPAIGN_MAX_AUDIENCE + 1 : 2 ** 31 - 1]
  );
  const ids = rows.map((row) => row.id);
  if (segment === null || ids.length === 0) return ids;
  const metrics = await metricsOf(db, ids);
  return ids
    .filter((id) => metrics.get(id)?.segment === segment)
    .slice(0, CAMPAIGN_MAX_AUDIENCE + 1);
}

/**
 * Estimates the audience of a campaign (T2.1), without locking anything.
 *
 * @param db - Database port.
 * @param target - The tag and the segment.
 * @returns How many customers it would reach, up to one past the limit.
 */
export async function previewAudience(
  db: Db,
  target: CampaignTarget
): Promise<{ eligibleCount: number }> {
  return { eligibleCount: (await audienceOf(db, target)).length };
}

/**
 * Creates a draft (T1.1 in order V → T; V is the route's), audited without its texts.
 *
 * @param tx - The write's transaction.
 * @param body - The validated draft.
 * @param actor - Who writes.
 * @returns The draft, or why not.
 */
export async function createDraft(
  tx: TxQuery,
  body: CampaignCreate,
  actor: Actor
): Promise<Campaign | CampaignRefusal> {
  const tagId = body.targetTagId ?? null;
  if (tagId !== null) {
    const [tag] = await tx.query<{ id: number }>(
      'SELECT id FROM crm_tags WHERE id = ? AND is_active = 1 FOR UPDATE',
      [tagId]
    );
    if (tag === undefined) return 'CRM_TAG_NOT_FOUND';
  }
  const inserted = await tx.query(
    'INSERT INTO email_campaigns (name, subject_es, body_es, subject_en, body_en, cta_label_es, cta_label_en, cta_url, target_tag_id, target_segment, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      body.name,
      body.subjectEs,
      body.bodyEs,
      body.subjectEn,
      body.bodyEn,
      body.ctaLabelEs ?? null,
      body.ctaLabelEn ?? null,
      body.ctaUrl ?? null,
      tagId,
      body.targetSegment ?? null,
      actor.userId,
    ]
  );
  const id = (inserted as unknown as { insertId: number }).insertId;
  const campaign = campaignOf((await readCampaign(tx, id)) as StoredCampaign);
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'CAMPAIGN_DRAFT_CREATED',
    entityType: 'campaign',
    entityId: `campaign:${id}`,
    before: null,
    after: {
      targetTagId: campaign.targetTagId,
      targetSegment: campaign.targetSegment,
      hasButton: campaign.ctaUrl !== null,
    },
    ip: actor.ip,
  });
  return campaign;
}

/**
 * The shared lock of launches and cancellations (815_AN): every campaign, in id order, so two of
 * them never run at once and never deadlock. It is the first statement of the work.
 */
async function lockAllCampaigns(tx: TxQuery): Promise<void> {
  await tx.query('SELECT id FROM email_campaigns ORDER BY id FOR UPDATE');
}

/**
 * Sends of the mailbox in the last 24 hours, counting the campaign mail already queued (T1.2 Q).
 *
 * @param tx - The launch's transaction, under the shared lock.
 * @param now - The current time.
 * @returns How many of the day's sends are taken.
 */
async function smtpUsedLast24h(tx: TxQuery, now: Date): Promise<number> {
  const [row] = await tx.query<{ used: number | string }>(
    "SELECT (SELECT COUNT(*) FROM outbox_events WHERE status = 'SENT' AND sent_at >= ?) + (SELECT COUNT(*) FROM email_campaign_deliveries WHERE status = 'QUEUED') AS used",
    [new Date(now.getTime() - DAY_MS)]
  );
  return Number(row.used);
}

/**
 * Launches a draft (T1.2 in order M → E → D → A → Q): queues one delivery and one outbox mail per
 * recipient in the same transaction and audits the count, never who.
 *
 * @param tx - The write's transaction.
 * @param id - The campaign.
 * @param actor - Who launches.
 * @param context - Whether SMTP is configured, and the clock.
 * @returns The queued campaign, or why not.
 */
export async function launchCampaign(
  tx: TxQuery,
  id: number,
  actor: Actor,
  context: { mailReady: boolean; now: Date }
): Promise<Campaign | CampaignRefusal> {
  await lockAllCampaigns(tx);
  if (!context.mailReady) return 'MAIL_UNAVAILABLE';
  const campaign = await readCampaign(tx, id);
  if (campaign === undefined) return 'CAMPAIGN_NOT_FOUND';
  if (campaign.status !== 'DRAFT') return 'CAMPAIGN_STATUS_CONFLICT';
  const audience = await audienceOf(tx, {
    targetTagId: campaign.target_tag_id,
    targetSegment: campaign.target_segment,
  });
  if (audience.length < 1 || audience.length > CAMPAIGN_MAX_AUDIENCE) {
    return 'CAMPAIGN_AUDIENCE_OUT_OF_RANGE';
  }
  const room = Math.max(
    0,
    SMTP_DAILY_LIMIT -
      (await smtpUsedLast24h(tx, context.now)) -
      TRANSACTIONAL_RESERVE
  );
  if (audience.length > room) return 'CAMPAIGN_DAILY_QUOTA';
  await tx.query(
    'INSERT INTO email_campaign_deliveries (campaign_id, user_id) SELECT ?, id FROM users WHERE id IN (?) ORDER BY id',
    [id, audience]
  );
  const queued = await tx.query(
    "INSERT INTO outbox_events (event_type, payload) SELECT 'CAMPAIGN_EMAIL', JSON_OBJECT('campaignId', campaign_id, 'deliveryId', id, 'userId', user_id) FROM email_campaign_deliveries WHERE campaign_id = ? ORDER BY id",
    [id]
  );
  const firstEvent = (queued as unknown as { insertId: number }).insertId;
  await tx.query(
    "UPDATE email_campaign_deliveries d JOIN outbox_events o ON o.id >= ? AND o.event_type = 'CAMPAIGN_EMAIL' AND JSON_VALUE(o.payload, '$.deliveryId') = d.id SET d.outbox_event_id = o.id WHERE d.campaign_id = ?",
    [firstEvent, id]
  );
  await tx.query(
    "UPDATE email_campaigns SET status = 'QUEUED', recipient_count = ?, launched_by = ?, launched_at = ? WHERE id = ?",
    [audience.length, actor.userId, context.now, id]
  );
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'CAMPAIGN_LAUNCHED',
    entityType: 'campaign',
    entityId: `campaign:${id}`,
    before: { status: 'DRAFT' },
    after: { status: 'QUEUED', recipientCount: audience.length },
    ip: actor.ip,
  });
  return campaignOf((await readCampaign(tx, id)) as StoredCampaign);
}

/**
 * Cancels a draft or a campaign being sent (T1.4 in order E → C): what is still queued is not
 * sent; what was sent stays counted.
 *
 * @param tx - The write's transaction.
 * @param id - The campaign.
 * @param actor - Who cancels.
 * @returns The cancelled campaign, or why not.
 */
export async function cancelCampaign(
  tx: TxQuery,
  id: number,
  actor: Actor
): Promise<Campaign | CampaignRefusal> {
  await lockAllCampaigns(tx);
  const campaign = await readCampaign(tx, id);
  if (campaign === undefined) return 'CAMPAIGN_NOT_FOUND';
  if (campaign.status !== 'DRAFT' && campaign.status !== 'QUEUED') {
    return 'CAMPAIGN_STATUS_CONFLICT';
  }
  await tx.query(
    "UPDATE email_campaigns SET status = 'CANCELLED' WHERE id = ?",
    [id]
  );
  await tx.query(
    "UPDATE email_campaign_deliveries SET status = 'CANCELLED' WHERE campaign_id = ? AND status = 'QUEUED'",
    [id]
  );
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'CAMPAIGN_CANCELLED',
    entityType: 'campaign',
    entityId: `campaign:${id}`,
    before: { status: campaign.status },
    after: { status: 'CANCELLED' },
    ip: actor.ip,
  });
  return campaignOf((await readCampaign(tx, id)) as StoredCampaign);
}

/**
 * Turns marketing e-mails off for an account (T1.3), whatever it chose before; doing it twice
 * changes nothing. An account that no longer exists has nothing to turn off.
 *
 * @param tx - The transaction.
 * @param userId - The account the token named.
 * @param ip - Where the request came from, for the audit.
 */
export async function unsubscribe(
  tx: TxQuery,
  userId: string,
  ip: string | null
): Promise<void> {
  const [account] = await tx.query<{ id: string }>(
    'SELECT id FROM users WHERE id = ? FOR UPDATE',
    [userId]
  );
  if (account === undefined) return;
  await tx.query(
    'INSERT INTO user_privacy_preferences (user_id, marketing_opt_in, marketing_consent_at, marketing_consent_ip) VALUES (?, 0, UTC_TIMESTAMP(), ?) ON DUPLICATE KEY UPDATE marketing_opt_in = 0, marketing_consent_at = UTC_TIMESTAMP(), marketing_consent_ip = VALUES(marketing_consent_ip)',
    [userId, ip]
  );
  await recordAudit(tx, {
    userId: null,
    action: 'MARKETING_UNSUBSCRIBED_ONE_CLICK',
    entityType: 'user',
    entityId: userId,
    before: null,
    after: { marketingOptIn: false },
    ip,
  });
}

/** The queued mail of one delivery, as the outbox carries it. */
export interface CampaignMailEvent {
  campaignId: number;
  deliveryId: number;
  userId: string;
}

/** What one campaign mail says to its recipient, in their language. */
export interface CampaignMail {
  to: string;
  userId: string;
  preferredLocale: string;
  subjectEs: string;
  bodyEs: string;
  subjectEn: string;
  bodyEn: string;
  ctaUrl: string | null;
  ctaLabelEs: string | null;
  ctaLabelEn: string | null;
}

/** How one delivery ends. */
export type DeliveryOutcome =
  'SENT' | 'FAILED' | 'SKIPPED_OPT_OUT' | 'CANCELLED';

/**
 * Checks one delivery again right before it is sent (T2.2): a campaign that is no longer being
 * sent cancels it; a recipient who left, turned consent off or became staff skips it.
 *
 * @param db - Database port.
 * @param event - The queued mail.
 * @returns The mail to send, or how the delivery ends without one.
 */
export async function campaignMailOf(
  db: Pick<Db, 'query'>,
  event: CampaignMailEvent
): Promise<CampaignMail | 'CANCELLED' | 'SKIPPED_OPT_OUT'> {
  const [row] = await db.query<{
    campaign_status: string;
    delivery_status: string;
    email: string | null;
    preferred_locale: string | null;
    eligible: number;
    subject_es: string;
    body_es: string;
    subject_en: string;
    body_en: string;
    cta_url: string | null;
    cta_label_es: string | null;
    cta_label_en: string | null;
  }>(
    `SELECT c.status AS campaign_status, d.status AS delivery_status, u.email, u.preferred_locale, (u.is_active = 1 AND COALESCE(p.marketing_opt_in, 0) = 1 AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_id = 'customer') AND NOT EXISTS (SELECT 1 FROM user_roles s WHERE s.user_id = u.id AND s.role_id <> 'customer')) AS eligible, c.subject_es, c.body_es, c.subject_en, c.body_en, c.cta_url, c.cta_label_es, c.cta_label_en FROM email_campaign_deliveries d JOIN email_campaigns c ON c.id = d.campaign_id LEFT JOIN users u ON u.id = d.user_id LEFT JOIN user_privacy_preferences p ON p.user_id = u.id WHERE d.id = ? AND d.campaign_id = ?`,
    [event.deliveryId, event.campaignId]
  );
  if (row?.campaign_status !== 'QUEUED' || row.delivery_status !== 'QUEUED') {
    return 'CANCELLED';
  }
  if (row.email === null || Number(row.eligible) !== 1) {
    return 'SKIPPED_OPT_OUT';
  }
  return {
    to: row.email,
    userId: event.userId,
    preferredLocale: row.preferred_locale ?? 'es-MX',
    subjectEs: row.subject_es,
    bodyEs: row.body_es,
    subjectEn: row.subject_en,
    bodyEn: row.body_en,
    ctaUrl: row.cta_url,
    ctaLabelEs: row.cta_label_es,
    ctaLabelEn: row.cta_label_en,
  };
}

/**
 * Closes one delivery under its campaign's lock (T2.2): marks it, adds to its counter and, when
 * nothing of a campaign being sent is left in the queue, completes the campaign. A mail that did
 * leave is recorded as sent even when the campaign was cancelled meanwhile.
 *
 * @param tx - The transaction.
 * @param event - The queued mail.
 * @param outcome - How it ended.
 * @param now - When.
 */
export async function closeDelivery(
  tx: TxQuery,
  event: CampaignMailEvent,
  outcome: DeliveryOutcome,
  now: Date
): Promise<void> {
  const [campaign] = await tx.query<{ status: string }>(
    'SELECT status FROM email_campaigns WHERE id = ? FOR UPDATE',
    [event.campaignId]
  );
  const marked: unknown = await tx.query(
    "UPDATE email_campaign_deliveries SET status = ?, sent_at = ? WHERE id = ? AND campaign_id = ? AND (status = 'QUEUED' OR (? = 'SENT' AND status = 'CANCELLED'))",
    [
      outcome,
      outcome === 'SENT' ? now : null,
      event.deliveryId,
      event.campaignId,
      outcome,
    ]
  );
  // One static statement adds one to the counter of the outcome; a cancellation counts nowhere.
  const counted = (marked as { affectedRows: number }).affectedRows === 1;
  if (counted && outcome !== 'CANCELLED') {
    await tx.query(
      "UPDATE email_campaigns SET sent_count = sent_count + (? = 'SENT'), failed_count = failed_count + (? = 'FAILED'), skipped_opt_out_count = skipped_opt_out_count + (? = 'SKIPPED_OPT_OUT') WHERE id = ?",
      [outcome, outcome, outcome, event.campaignId]
    );
  }
  if (campaign?.status !== 'QUEUED') return;
  const [left] = await tx.query<{ id: number }>(
    "SELECT id FROM email_campaign_deliveries WHERE campaign_id = ? AND status = 'QUEUED' LIMIT 1",
    [event.campaignId]
  );
  if (left === undefined) {
    await tx.query(
      "UPDATE email_campaigns SET status = 'COMPLETED' WHERE id = ? AND status = 'QUEUED'",
      [event.campaignId]
    );
  }
}
