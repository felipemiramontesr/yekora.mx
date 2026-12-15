/**
 * Contract of the e-mail campaigns (FC 088, K-49 part B) shared by the API
 * (`/v1/admin/campaigns/*`, `/v1/campaigns/unsubscribe`), its client and the console
 * `{area}campanas/`: the drafts, their launch and cancellation, the estimate of the audience and the
 * diagnosis of the domain's mail authentication (SPF, DKIM and DMARC).
 *
 * A campaign reaches only active customers of the CRM who opted in to marketing e-mails (T0.1),
 * at most {@link CAMPAIGN_MAX_AUDIENCE} of them (T1.2 A). Its texts are plain text in both
 * languages; each recipient gets one language only.
 *
 * @module
 */
import { z } from 'zod';
import { CRM_SEGMENTS } from './crmTypes';
import { cursorFields, cursorPage, searchFields } from './cursorPage';

/** The life of a campaign (T1.2, T1.4). */
const CAMPAIGN_STATUSES = [
  'DRAFT',
  'QUEUED',
  'COMPLETED',
  'CANCELLED',
] as const;

/** The most recipients one campaign may have (T1.2 A). */
export const CAMPAIGN_MAX_AUDIENCE = 500;

/** Where a campaign's button may lead: only the store's own site (T1.1 V). */
const CAMPAIGN_CTA_PREFIX = 'https://yekora.mx/';

/** One campaign as the console lists it. */
export const campaignSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  subjectEs: z.string(),
  bodyEs: z.string(),
  subjectEn: z.string(),
  bodyEn: z.string(),
  ctaLabelEs: z.string().nullable(),
  ctaLabelEn: z.string().nullable(),
  ctaUrl: z.string().nullable(),
  targetTagId: z.number().int().positive().nullable(),
  targetSegment: z.enum(CRM_SEGMENTS).nullable(),
  status: z.enum(CAMPAIGN_STATUSES),
  recipientCount: z.number().int().nonnegative(),
  sentCount: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
  skippedOptOutCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  launchedAt: z.string().nullable(),
});

/** One campaign. */
export type Campaign = z.infer<typeof campaignSchema>;

/** One page of campaigns, newest first. */
export const campaignPageSchema = cursorPage(campaignSchema);

/** Query of `GET /v1/admin/campaigns`. */
export const campaignQuerySchema = z.strictObject({
  ...cursorFields(100),
  ...searchFields,
});

/** Who a campaign is for: a tag of the CRM, a segment, both or neither. */
const target = {
  targetTagId: z.number().int().positive().nullable().optional(),
  targetSegment: z.enum(CRM_SEGMENTS).nullable().optional(),
};

/** The text of a button, trimmed: 1 to 60 characters. */
const ctaLabel = z.string().trim().min(1).max(60);

/**
 * Body of `POST /v1/admin/campaigns` (T1.1 V): a name, a subject and a body in each language and,
 * optionally, a button that leads inside the store's site with its text in both languages.
 */
export const campaignCreateSchema = z
  .strictObject({
    name: z.string().trim().min(3).max(80),
    subjectEs: z.string().trim().min(3).max(140),
    bodyEs: z.string().trim().min(10).max(4000),
    subjectEn: z.string().trim().min(3).max(140),
    bodyEn: z.string().trim().min(10).max(4000),
    ctaUrl: z.url().max(512).startsWith(CAMPAIGN_CTA_PREFIX).optional(),
    ctaLabelEs: ctaLabel.optional(),
    ctaLabelEn: ctaLabel.optional(),
    ...target,
  })
  .refine((draft) =>
    draft.ctaUrl === undefined
      ? draft.ctaLabelEs === undefined && draft.ctaLabelEn === undefined
      : draft.ctaLabelEs !== undefined && draft.ctaLabelEn !== undefined
  );

/** A new draft as it is sent. */
export type CampaignCreate = z.infer<typeof campaignCreateSchema>;

/** Body of `POST /v1/admin/campaigns/audience-preview`. */
export const audiencePreviewSchema = z.strictObject(target);

/** Who an estimate or a launch reaches. */
export type CampaignTarget = z.infer<typeof audiencePreviewSchema>;

/**
 * Answer of the estimate: how many customers the campaign would reach now, counted up to one past
 * the limit (`CAMPAIGN_MAX_AUDIENCE + 1` means "more than the limit").
 */
export const audiencePreviewResultSchema = z.object({
  eligibleCount: z.number().int().nonnegative(),
});

/** The verdict on one DNS record (T2.4): a failed or timed-out lookup is an error, never ok. */
const MAIL_AUTH_STATUSES = ['ok', 'missing', 'error'] as const;

/** The verdict on one record. */
export type MailAuthStatus = (typeof MAIL_AUTH_STATUSES)[number];

/** The diagnosis of the sending domain (T2.4). */
export const deliverabilitySchema = z.object({
  domain: z.string(),
  /** True only when SPF, DKIM and DMARC are all ok. */
  ready: z.boolean(),
  spf: z.object({ status: z.enum(MAIL_AUTH_STATUSES) }),
  dkim: z.object({
    status: z.enum(MAIL_AUTH_STATUSES),
    /** The selectors that answered with a key. */
    selectors: z.array(z.string()),
  }),
  dmarc: z.object({
    status: z.enum(MAIL_AUTH_STATUSES),
    /** The published policy, when there is one; `none` only monitors (a warning in the console). */
    policy: z.string().nullable(),
  }),
});

/** The diagnosis of the domain. */
export type Deliverability = z.infer<typeof deliverabilitySchema>;

/** Answer of `POST /v1/campaigns/unsubscribe`. */
export const unsubscribeResultSchema = z.object({
  unsubscribed: z.literal(true),
});
