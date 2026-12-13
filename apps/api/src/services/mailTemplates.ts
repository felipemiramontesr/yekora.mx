/**
 * The mail panel (FC 102 F0, K-103): the rules of every kind of mail (whether the store may
 * rewrite it, which fields and which tokens) and the list the panel reads, each kind in both
 * languages with the words it is sent with and a preview rendered with made-up data.
 *
 * The 14 kinds of security, recovery, two-step verification, the law (LFPDPPP), the alerts of the
 * operation and the campaigns are shown and never rewritten (`editable: false`). A row of
 * `mail_templates` holds the store's own words; with none, the code's are sent. A row that cannot
 * be read as words is ignored, so the panel shows what is really sent: the code's.
 *
 * @module
 */
import { z } from 'zod';
import type {
  MailTemplate,
  MailTemplateCategory,
  MailTemplateField,
  MailToken,
} from '../../../../lib/account/mailTemplateTypes';
import type { Db } from './db';
import type { MailLocale } from './emailTemplate';
import type { MailWordsOverride } from './mailRender';
import {
  MAIL_KINDS,
  MAIL_LOCALES,
  type MailKind,
  renderSample,
} from './mailSamples';

/** What may be rewritten in one kind of mail, and with which tokens. */
interface MailTemplateRule {
  category: MailTemplateCategory;
  editableFields: readonly MailTemplateField[];
  allowedTokens: readonly MailToken[];
  requiredTokens: readonly MailToken[];
}

/** A kind that is shown and never rewritten. */
const locked = (category: MailTemplateCategory): MailTemplateRule => ({
  category,
  editableFields: [],
  allowedTokens: [],
  requiredTokens: [],
});

/** Every text field of a mail the buyer reads. */
const ALL_FIELDS = ['subject', 'heading', 'paragraphs'] as const;

/** A mail of an order: its number is required; the buyer's name and the store's address may go in. */
const orderMail: MailTemplateRule = {
  category: 'buyer',
  editableFields: ALL_FIELDS,
  allowedTokens: ['name', 'order', 'support'],
  requiredTokens: ['order'],
};

/**
 * The rules of the 25 kinds (FC 102 T1.1): 11 rewritable, 14 locked. Sign-in, password and
 * cancellation mail go to every account, so they are the buyer's; two-step verification is
 * mandatory for the staff, so it is the staff's; the payments and maintenance alerts are the
 * operation's.
 */
const MAIL_TEMPLATE_RULES: Readonly<Record<MailKind, MailTemplateRule>> = {
  POS_RECEIPT_EMAIL: {
    category: 'buyer',
    editableFields: ALL_FIELDS,
    allowedTokens: ['order', 'support'],
    requiredTokens: ['order'],
  },
  ORDER_CONFIRMED: orderMail,
  ORDER_EXPIRED: orderMail,
  ORDER_CANCELLED: orderMail,
  ORDER_REFUNDED: orderMail,
  ORDER_PREPARED: orderMail,
  RETURN_REFUNDED: {
    category: 'buyer',
    editableFields: ALL_FIELDS,
    allowedTokens: ['name', 'order', 'amount', 'support'],
    requiredTokens: ['order', 'amount'],
  },
  ORDER_SHIPPED: {
    category: 'buyer',
    editableFields: ALL_FIELDS,
    allowedTokens: ['name', 'order', 'carrier', 'tracking', 'support'],
    requiredTokens: ['order', 'carrier', 'tracking'],
  },
  INVOICE_DELIVERED: {
    category: 'buyer',
    editableFields: ALL_FIELDS,
    allowedTokens: ['order', 'support'],
    requiredTokens: ['order', 'support'],
  },
  STOCK_BACK_IN_STOCK: {
    category: 'buyer',
    editableFields: ALL_FIELDS,
    allowedTokens: ['product', 'support'],
    requiredTokens: ['product'],
  },
  STAFF_INVITED: {
    category: 'staff',
    editableFields: ['paragraphs[0]'],
    allowedTokens: ['roles', 'support'],
    requiredTokens: ['roles'],
  },
  SIGN_IN_CODE: locked('buyer'),
  PASSWORD_RESET: locked('buyer'),
  PASSWORD_CHANGED: locked('buyer'),
  ACCOUNT_CANCELLED: locked('buyer'),
  CAMPAIGN_EMAIL: locked('buyer'),
  TOTP_ENABLED: locked('staff'),
  TOTP_RECOVERED: locked('staff'),
  TOTP_DISABLED: locked('staff'),
  TOTP_BACKUP_CODES_REGENERATED: locked('staff'),
  PAYMENTS_MODE_APPROVED: locked('operations'),
  PAYMENTS_PROBE_FAILED: locked('operations'),
  WEBHOOK_SIGNATURE_ANOMALY: locked('operations'),
  MAINTENANCE_ENABLED: locked('operations'),
  MAINTENANCE_DISABLED: locked('operations'),
};

/** One row of `mail_templates`, with the name of who saved it. */
interface TemplateRow {
  event_type: string;
  locale: string;
  subject: string;
  heading: string;
  paragraphs_json: string;
  version: number;
  updated_at: Date;
  updated_by_name: string | null;
}

/** The paragraphs of a row, as the table holds them. */
const paragraphsSchema = z.array(z.string()).min(1);

/** The store's own words of one kind in one language. */
interface SavedWords {
  words: Required<MailWordsOverride>;
  version: number;
  updatedAt: Date;
  updatedByName: string | null;
}

/** The paragraphs of a row, or null when they are not a list of words. */
function paragraphsOf(json: string): string[] | null {
  try {
    const parsed = paragraphsSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The rows of the store's own words, by kind and language; unreadable ones are left out. */
async function savedWords(db: Db): Promise<Map<string, SavedWords>> {
  const rows = await db.query<TemplateRow>(
    'SELECT t.event_type, t.locale, t.subject, t.heading, t.paragraphs_json, t.version, t.updated_at, u.full_name AS updated_by_name FROM mail_templates t LEFT JOIN users u ON u.id = t.updated_by'
  );
  const saved = new Map<string, SavedWords>();
  for (const row of rows) {
    const paragraphs = paragraphsOf(row.paragraphs_json);
    if (paragraphs === null) continue;
    saved.set(`${row.event_type}|${row.locale}`, {
      words: { subject: row.subject, heading: row.heading, paragraphs },
      version: Number(row.version),
      updatedAt: new Date(row.updated_at),
      updatedByName: row.updated_by_name,
    });
  }
  return saved;
}

/** One kind in one language, with its rules, its words and its preview. */
async function templateOf(
  kind: MailKind,
  locale: MailLocale,
  saved: SavedWords | undefined
): Promise<MailTemplate> {
  const rule = MAIL_TEMPLATE_RULES[kind];
  const editable = rule.editableFields.length > 0;
  // Only a rewritable kind is ever sent with the store's words.
  const custom = editable ? saved : undefined;
  const { message, words } = await renderSample(kind, locale, custom?.words);
  return {
    eventType: kind,
    locale,
    category: rule.category,
    editable,
    editableFields: [...rule.editableFields],
    allowedTokens: [...rule.allowedTokens],
    requiredTokens: [...rule.requiredTokens],
    source: custom ? 'custom' : 'default',
    version: custom?.version ?? 0,
    updatedAt: custom?.updatedAt.toISOString() ?? null,
    updatedByName: custom?.updatedByName ?? null,
    subject: words.subject,
    heading: words.heading,
    paragraphs: words.paragraphs,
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
