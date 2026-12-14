/**
 * The mail panel (FC 102, K-103): the rules of every kind of mail (whether the store may rewrite
 * it, which fields and which tokens), the list the panel reads, the preview of a draft and the
 * save and reset of the store's own words.
 *
 * The 14 kinds of security, recovery, two-step verification, the law (LFPDPPP), the alerts of the
 * operation and the campaigns are shown and never rewritten (`editable: false`). A row of
 * `mail_templates` holds the store's own words as templates with tokens; with none, the defaults
 * of `mailWords.ts` are sent. A row the gate refuses is shown and sent as the defaults (T1.2), so
 * the panel shows what is really sent.
 *
 * @module
 */
import type {
  MailTemplate,
  MailTemplateCategory,
} from '../../../../lib/account/mailTemplateTypes';
import { recordAudit } from './audit';
import type { Db, TxQuery } from './db';
import type { MailLocale } from './emailTemplate';
import {
  MAIL_KINDS,
  MAIL_LOCALES,
  type MailKind,
  renderSample,
} from './mailSamples';
import {
  DEFAULT_WORDS,
  EDITABLE_RULES,
  type EditableKind,
  isEditableKind,
  judgeDraft,
  judgeStored,
  type StoredWords,
  type TemplateWords,
} from './mailWords';
import { enqueueMail } from './outbox';

/**
 * The section of the panel of each kind (FC 102 F0). Sign-in, password and cancellation mail go
 * to every account, so they are the buyer's; two-step verification and the invitation are the
 * staff's; the payments and maintenance alerts are the operation's.
 */
const CATEGORIES: Readonly<Record<MailKind, MailTemplateCategory>> = {
  POS_RECEIPT_EMAIL: 'buyer',
  ORDER_CONFIRMED: 'buyer',
  ORDER_EXPIRED: 'buyer',
  ORDER_CANCELLED: 'buyer',
  ORDER_REFUNDED: 'buyer',
  ORDER_PREPARED: 'buyer',
  RETURN_REFUNDED: 'buyer',
  ORDER_SHIPPED: 'buyer',
  INVOICE_DELIVERED: 'buyer',
  STOCK_BACK_IN_STOCK: 'buyer',
  SIGN_IN_CODE: 'buyer',
  PASSWORD_RESET: 'buyer',
  PASSWORD_CHANGED: 'buyer',
  ACCOUNT_CANCELLED: 'buyer',
  CAMPAIGN_EMAIL: 'buyer',
  STAFF_INVITED: 'staff',
  TOTP_ENABLED: 'staff',
  TOTP_RECOVERED: 'staff',
  TOTP_DISABLED: 'staff',
  TOTP_BACKUP_CODES_REGENERATED: 'staff',
  PAYMENTS_MODE_APPROVED: 'operations',
  PAYMENTS_PROBE_FAILED: 'operations',
  WEBHOOK_SIGNATURE_ANOMALY: 'operations',
  MAINTENANCE_ENABLED: 'operations',
  MAINTENANCE_DISABLED: 'operations',
};

/** One row of `mail_templates`, with the name of who saved it. */
interface TemplateRow extends StoredWords {
  event_type: string;
  locale: string;
  version: number;
  updated_at: Date;
  updated_by_name: string | null;
}

/** The store's own words of one kind in one language, already through the gate. */
interface SavedWords {
  words: TemplateWords;
  version: number;
  updatedAt: Date;
  updatedByName: string | null;
}

/** A row as saved words, or undefined when the gate refuses it (T1.2). */
function savedOf(row: TemplateRow): SavedWords | undefined {
  const locale = MAIL_LOCALES.find((one) => one === row.locale);
  const verdict = locale && judgeStored(row.event_type, locale, row);
  if (verdict?.code !== 'TEMPLATE_VALID') return undefined;
  return {
    words: verdict.words,
    version: Number(row.version),
    updatedAt: new Date(row.updated_at),
    updatedByName: row.updated_by_name,
  };
}

/** The rows of the store's own words, by kind and language; refused ones are left out. */
async function savedWords(db: TxQuery): Promise<Map<string, SavedWords>> {
  const rows = await db.query<TemplateRow>(
    'SELECT t.event_type, t.locale, t.subject, t.heading, t.paragraphs_json, t.version, t.updated_at, u.full_name AS updated_by_name FROM mail_templates t LEFT JOIN users u ON u.id = t.updated_by'
  );
  const saved = new Map<string, SavedWords>();
  for (const row of rows) {
    const words = savedOf(row);
    if (words) saved.set(`${row.event_type}|${row.locale}`, words);
  }
  return saved;
}

/** One kind in one language, with its rules, its words and its preview. */
async function templateOf(
  kind: MailKind,
  locale: MailLocale,
  saved: SavedWords | undefined
): Promise<MailTemplate> {
  const editable = isEditableKind(kind);
  const rule = editable
    ? EDITABLE_RULES[kind]
    : { editableFields: [], allowedTokens: [], requiredTokens: [] };
  // Only a rewritable kind is ever sent with the store's words.
  const custom = editable ? saved : undefined;
  const { message, words } = await renderSample(kind, locale, custom?.words);
  // A rewritable kind shows its template, tokens and all; a locked one, the words it is sent with.
  const shown = editable
    ? (custom?.words ?? DEFAULT_WORDS[kind][locale])
    : words;
  return {
    eventType: kind,
    locale,
    category: CATEGORIES[kind],
    editable,
    editableFields: [...rule.editableFields],
    allowedTokens: [...rule.allowedTokens],
    requiredTokens: [...rule.requiredTokens],
    source: custom ? 'custom' : 'default',
    version: custom?.version ?? 0,
    updatedAt: custom?.updatedAt.toISOString() ?? null,
    updatedByName: custom?.updatedByName ?? null,
    subject: shown.subject,
    heading: shown.heading,
    paragraphs: [...shown.paragraphs],
    // Every sample is rendered by the brand template, so it always has its HTML body.
    preview: { html: message.html as string, text: message.text },
  };
}

/**
 * Every kind of mail in both languages (25 × 2), kind by kind and Spanish first, with its rules,
 * the words it is sent with and a preview rendered with made-up data. It reads and never writes.
 *
 * @param db - Database port, read only.
 * @returns The 50 entries of the panel.
 */
export async function listMailTemplates(db: Db): Promise<MailTemplate[]> {
  const saved = await savedWords(db);
  return Promise.all(
    MAIL_KINDS.flatMap((kind) =>
      MAIL_LOCALES.map((locale) =>
        templateOf(kind, locale, saved.get(`${kind}|${locale}`))
      )
    )
  );
}

/** Why a write or a preview of the panel is refused (T1.1, T1.4). */
export type TemplateRefusal =
  | 'TEMPLATE_NOT_FOUND'
  | 'TEMPLATE_LOCKED'
  | 'TEMPLATE_CONTENT_INVALID'
  | 'TEMPLATE_TOKENS_INVALID';

/** The pair a path names, once it is one of the 25 × 2. */
interface TemplateKey {
  kind: MailKind;
  locale: MailLocale;
}

/** The kind and language of a path, or null when they are not one of the 25 × 2. */
function keyOf(eventType: string, locale: string): TemplateKey | null {
  const kind = MAIL_KINDS.find((one) => one === eventType);
  const language = MAIL_LOCALES.find((one) => one === locale);
  return kind && language ? { kind, locale: language } : null;
}

/** The pair of a path that may be rewritten, or why it may not. */
function editableKeyOf(
  eventType: string,
  locale: string
): { kind: EditableKind; locale: MailLocale } | TemplateRefusal {
  const key = keyOf(eventType, locale);
  if (key === null) return 'TEMPLATE_NOT_FOUND';
  if (!isEditableKind(key.kind)) return 'TEMPLATE_LOCKED';
  return { kind: key.kind, locale: key.locale };
}

/** A draft through the gate (E, C, K), or why it is refused. */
function draftWords(
  eventType: string,
  locale: string,
  draft: unknown
):
  | { kind: EditableKind; locale: MailLocale; words: TemplateWords }
  | TemplateRefusal {
  const key = editableKeyOf(eventType, locale);
  if (typeof key === 'string') return key;
  const verdict = judgeDraft(key.kind, key.locale, draft);
  if (verdict.code !== 'TEMPLATE_VALID') return verdict.code;
  return { ...key, words: verdict.words };
}

/** The preview of a draft: what the mail would say, never saved. */
export interface DraftPreview {
  subject: string;
  html: string;
  text: string;
}

/**
 * The preview of a draft (FC 102 T1.4): the gate of a save, then the sample rendered with the
 * draft's words. It writes nothing: not the table, not the trail.
 *
 * @param eventType - The kind, as the path names it.
 * @param locale - The language, as the path names it.
 * @param draft - The body as it arrived.
 * @returns The refusal, or the subject and both bodies of the draft.
 */
export async function previewMailTemplate(
  eventType: string,
  locale: string,
  draft: unknown
): Promise<TemplateRefusal | DraftPreview> {
  const checked = draftWords(eventType, locale, draft);
  if (typeof checked === 'string') return checked;
  const { message } = await renderSample(
    checked.kind,
    checked.locale,
    checked.words
  );
  return {
    subject: message.subject,
    html: message.html as string,
    text: message.text,
  };
}

/** Who saves or resets, for the trail. */
interface Actor {
  userId: string;
  ip: string | null;
}

/** The saved row of one pair, read inside the write that changes it. */
async function rowOf(
  tx: TxQuery,
  kind: EditableKind,
  locale: MailLocale
): Promise<TemplateRow | undefined> {
  const [row] = await tx.query<TemplateRow>(
    'SELECT t.event_type, t.locale, t.subject, t.heading, t.paragraphs_json, t.version, t.updated_at, u.full_name AS updated_by_name FROM mail_templates t LEFT JOIN users u ON u.id = t.updated_by WHERE t.event_type = ? AND t.locale = ? FOR UPDATE',
    [kind, locale]
  );
  return row;
}

/**
 * The words and version of a row as the trail keeps them: no name, no address. The paragraphs go
 * as the table holds them, so a row written by hand is traced as it was, even unreadable.
 */
function stateOf(row: TemplateRow | undefined): object | null {
  if (row === undefined) return null;
  return {
    subject: row.subject,
    heading: row.heading,
    paragraphsJson: row.paragraphs_json,
    version: Number(row.version),
  };
}

/**
 * Saves the store's words of one pair (FC 102 T1.1): the gate in its order (E, C, K), then the
 * row is written with its version one higher than before and `MAIL_TEMPLATE_UPDATED` goes to the
 * trail with the words before and after. Runs inside the transaction of the request.
 *
 * @param tx - The transaction of the request.
 * @param eventType - The kind, as the path names it.
 * @param locale - The language, as the path names it.
 * @param draft - The body as it arrived.
 * @param actor - Who saves.
 * @returns The refusal, or the entry of the panel as saved.
 */
export async function saveMailTemplate(
  tx: TxQuery,
  eventType: string,
  locale: string,
  draft: unknown,
  actor: Actor
): Promise<TemplateRefusal | MailTemplate> {
  const checked = draftWords(eventType, locale, draft);
  if (typeof checked === 'string') return checked;
  const { kind, words } = checked;
  const before = await rowOf(tx, kind, checked.locale);
  const values = [
    words.subject,
    words.heading,
    JSON.stringify(words.paragraphs),
    actor.userId,
    kind,
    checked.locale,
  ];
  if (before) {
    await tx.query(
      'UPDATE mail_templates SET subject = ?, heading = ?, paragraphs_json = ?, updated_by = ?, version = version + 1 WHERE event_type = ? AND locale = ?',
      values
    );
  } else {
    await tx.query(
      'INSERT INTO mail_templates (subject, heading, paragraphs_json, updated_by, event_type, locale, version) VALUES (?, ?, ?, ?, ?, ?, 1)',
      values
    );
  }
  const after = await rowOf(tx, kind, checked.locale);
  await recordAudit(tx, {
    userId: actor.userId,
    action: 'MAIL_TEMPLATE_UPDATED',
    entityType: 'mail_templates',
    entityId: `${kind}|${checked.locale}`,
    before: stateOf(before),
    after: stateOf(after),
    ip: actor.ip,
  });
  return templateOf(kind, checked.locale, after && savedOf(after));
}

/**
 * Restores the default words of one pair (FC 102 F1): the row goes and `MAIL_TEMPLATE_RESET` goes
 * to the trail with the words it had. With no row there is nothing to restore: the answer is the
 * same entry and the trail is not written. Runs inside the transaction of the request.
 *
 * @param tx - The transaction of the request.
 * @param eventType - The kind, as the path names it.
 * @param locale - The language, as the path names it.
 * @param actor - Who restores.
 * @returns The refusal, or the entry of the panel with its default words.
 */
export async function resetMailTemplate(
  tx: TxQuery,
  eventType: string,
  locale: string,
  actor: Actor
): Promise<TemplateRefusal | MailTemplate> {
  const key = editableKeyOf(eventType, locale);
  if (typeof key === 'string') return key;
  const before = await rowOf(tx, key.kind, key.locale);
  if (before) {
    await tx.query(
      'DELETE FROM mail_templates WHERE event_type = ? AND locale = ?',
      [key.kind, key.locale]
    );
    await recordAudit(tx, {
      userId: actor.userId,
      action: 'MAIL_TEMPLATE_RESET',
      entityType: 'mail_templates',
      entityId: `${key.kind}|${key.locale}`,
      before: stateOf(before),
      after: null,
      ip: actor.ip,
    });
  }
  return templateOf(key.kind, key.locale, undefined);
}

/** Why a test of the panel is refused (T1.3). */
export type TestSendRefusal = 'TEMPLATE_NOT_FOUND' | 'TEST_MAIL_RATE_LIMITED';

/** How many tests one person may queue in an hour (T1.3, L). */
const TEST_MAIL_PER_HOUR = 5;

/**
 * Queues a test of one pair to the person who asks (FC 102 T1.3), in its order: the pair must be
 * one of the 25 × 2 (P), and the person must have queued fewer than five tests in the last hour
 * (L). The count reads `outbox_events`, so it holds across restarts and servers. The person's
 * row is locked first, so two requests at once cannot both pass with the fifth slot. The envelope
 * names no address: the dispatcher sends it to the person's own mail, never to anyone else.
 * Runs inside the transaction of the request.
 *
 * @param tx - The transaction of the request.
 * @param eventType - The kind, as the path names it.
 * @param locale - The language, as the path names it.
 * @param userId - Who asks; the only one the test can go to.
 * @returns The refusal, or `TEST_MAIL_QUEUED`.
 */
export async function testSendMailTemplate(
  tx: TxQuery,
  eventType: string,
  locale: string,
  userId: string
): Promise<TestSendRefusal | 'TEST_MAIL_QUEUED'> {
  const key = keyOf(eventType, locale);
  if (key === null) return 'TEMPLATE_NOT_FOUND';
  await tx.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
  const [row] = await tx.query<{ sent: number | string }>(
    "SELECT COUNT(*) AS sent FROM outbox_events WHERE event_type = 'MAIL_TEMPLATE_TEST' AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.userId')) = ? AND created_at >= NOW() - INTERVAL 1 HOUR",
    [userId]
  );
  if (Number(row?.sent ?? 0) >= TEST_MAIL_PER_HOUR) {
    return 'TEST_MAIL_RATE_LIMITED';
  }
  await enqueueMail(tx, {
    type: 'MAIL_TEMPLATE_TEST',
    kind: key.kind,
    locale: key.locale,
    userId,
  });
  return 'TEST_MAIL_QUEUED';
}
