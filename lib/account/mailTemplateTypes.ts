/**
 * The mail panel (FC 102, K-103): the shape of `GET /v1/admin/mail/templates`, shared by the API
 * and the browser (ADR 0008). Only the owner and the administrators hold `mail:templates`.
 *
 * Every kind of mail the store sends is listed in both languages, with what may be rewritten in
 * it, the words it is sent with now and a preview rendered with made-up data. The 14 kinds of
 * security, law, operation and campaigns are shown but never rewritten here.
 *
 * @module
 */
import { z } from 'zod';

/** Who reads a kind of mail, to group the panel: the buyer, the operation of the store, the staff. */
export const MAIL_TEMPLATE_CATEGORIES = [
  'buyer',
  'operations',
  'staff',
] as const;

/** One group of the panel. */
export type MailTemplateCategory = (typeof MAIL_TEMPLATE_CATEGORIES)[number];

/**
 * The closed catalog of neutral tokens (FC 102 T1.1): the same in both languages, each replaced
 * by its escaped value when the mail is sent. `{support}` is the store's address, so no `@` is
 * ever written by hand.
 */
const MAIL_TOKENS = [
  'name',
  'order',
  'amount',
  'carrier',
  'tracking',
  'product',
  'roles',
  'support',
] as const;

/** One neutral token, without its braces. */
export type MailToken = (typeof MAIL_TOKENS)[number];

/**
 * What may be rewritten in one kind of mail: the subject, the heading, every paragraph, or only
 * the first paragraph (the welcome of a staff invitation).
 */
const MAIL_TEMPLATE_FIELDS = [
  'subject',
  'heading',
  'paragraphs',
  'paragraphs[0]',
] as const;

/** One field that may be rewritten. */
export type MailTemplateField = (typeof MAIL_TEMPLATE_FIELDS)[number];

/** The two languages every mail is written in. */
const mailTemplateLocaleSchema = z.enum(['es-MX', 'en']);

/** One kind of mail in one language, as the panel shows it. */
const mailTemplateSchema = z.object({
  /** The kind of mail, as the outbox names it. */
  eventType: z.string(),
  locale: mailTemplateLocaleSchema,
  category: z.enum(MAIL_TEMPLATE_CATEGORIES),
  /** Whether the store may rewrite its words; the 14 kinds of security and law may not. */
  editable: z.boolean(),
  editableFields: z.array(z.enum(MAIL_TEMPLATE_FIELDS)),
  allowedTokens: z.array(z.enum(MAIL_TOKENS)),
  requiredTokens: z.array(z.enum(MAIL_TOKENS)),
  /** `custom` when the store saved its own words, `default` when the code's are sent. */
  source: z.enum(['default', 'custom']),
  /** How many times its own words were saved; 0 while the code's are sent. */
  version: z.number().int().nonnegative(),
  updatedAt: z.string().nullable(),
  /** The name of who saved them last, never an address. */
  updatedByName: z.string().nullable(),
  subject: z.string(),
  heading: z.string(),
  paragraphs: z.array(z.string()),
  /** The mail as it is sent, with made-up data: its HTML for a sandboxed frame and its text. */
  preview: z.object({ html: z.string(), text: z.string() }),
});

/** One kind of mail in one language, as the panel shows it. */
export type MailTemplate = z.infer<typeof mailTemplateSchema>;

/** The answer of `GET /v1/admin/mail/templates`: 25 kinds × 2 languages. */
export const mailTemplateListSchema = z.object({
  templates: z.array(mailTemplateSchema),
});
