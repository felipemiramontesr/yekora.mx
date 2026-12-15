/**
 * Campaigns client (FC 088): what `{area}campanas/` asks `/v1/admin/campaigns/*`, and what the
 * public unsubscribe page asks `/v1/campaigns/unsubscribe`. Only a session with `campaigns:read`
 * gets the campaigns, the health of the sending domain and the audience estimate, and only one
 * with `campaigns:write` creates, launches or cancels; the API decides, this client only carries
 * the request.
 *
 * Every console request carries credentials (the session cookie) and every write an
 * `Idempotency-Key`: the console keeps the same key only to repeat a request that got no answer,
 * and draws a new one for a new intent (T2.7). Answers are checked against the schemas the API
 * uses (lib/account/campaignTypes.ts). Like the other clients it never throws: offline, a timeout,
 * an answer outside the contract or a refusal become a typed reason, the refusal by its machine
 * code (the problem's `detail`).
 *
 * @module
 */
import {
  audiencePreviewResultSchema,
  campaignPageSchema,
  campaignSchema,
  deliverabilitySchema,
  unsubscribeResultSchema,
  type CampaignCreate,
  type CampaignTarget,
} from '@/lib/account/campaignTypes';
import {
  API_URL,
  call,
  consoleRequests,
  json,
  type TransportFailure,
} from './http';

/** Hostinger may wake the API from sleep; the first request pays its start-up. */
const TIMEOUT_MS = 25_000;

/** Refusals the console explains by name. */
const CODES = [
  'CAMPAIGN_NOT_FOUND',
  'CAMPAIGN_STATUS_CONFLICT',
  'CAMPAIGN_AUDIENCE_OUT_OF_RANGE',
  'CAMPAIGN_DAILY_QUOTA',
  'CRM_TAG_NOT_FOUND',
  'CAMPAIGN_PAYLOAD_INVALID',
  'MAIL_UNAVAILABLE',
  'INVALID_CURSOR',
  'PERMISSION_DENIED',
  'SECOND_FACTOR_REQUIRED',
  'SESSION_INVALID_OR_EXPIRED',
] as const;

/** Why a request of the console gave no usable answer. */
export type CampaignFailure =
  (typeof CODES)[number] | 'rate_limited' | 'unknown' | TransportFailure;

/** One list request with its filters, and one write with its key. */
const { list, write } = consoleRequests(CODES, TIMEOUT_MS);

/**
 * One page of the campaigns, newest first.
 *
 * @param filters - What was searched (FC 105 F2; the language goes only with words) and where the
 *   previous page ended.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The page, or why there is none.
 */
export function listCampaigns(
  filters: { q?: string; lang?: string; cursor?: string } = {},
  fetchImpl: typeof fetch = fetch
) {
  return list(
    '/v1/admin/campaigns',
    {
      q: filters.q,
      lang: filters.q ? filters.lang : undefined,
      cursor: filters.cursor,
    },
    campaignPageSchema,
    fetchImpl
  );
}

/**
 * The live diagnosis of SPF, DKIM and DMARC of the sending domain.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The verdict of each record, or why there is none.
 */
export function readDeliverability(fetchImpl: typeof fetch = fetch) {
  return list(
    '/v1/admin/campaigns/deliverability',
    {},
    deliverabilitySchema,
    fetchImpl
  );
}

/**
 * How many customers a campaign would reach now. It only reads, so a repeat is harmless.
 *
 * @param target - The tag and the segment, either or both absent for everyone opted in.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The count, or why there is none.
 */
export function previewAudience(
  target: CampaignTarget,
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'POST',
    '/v1/admin/campaigns/audience-preview',
    target,
    crypto.randomUUID(),
    audiencePreviewResultSchema,
    fetchImpl
  );
}

/**
 * Saves a bilingual draft.
 *
 * @param draft - Its name, both subjects and bodies, the optional button and the audience.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The draft, or why it was refused.
 */
export function createCampaign(
  draft: CampaignCreate,
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'POST',
    '/v1/admin/campaigns',
    draft,
    idempotencyKey,
    campaignSchema,
    fetchImpl
  );
}

/**
 * Launches a draft or cancels a campaign: a POST without a body.
 *
 * @param id - The campaign.
 * @param action - `launch` or `cancel`.
 * @param idempotencyKey - The same for a repeat of a request that got no answer.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The campaign as it stands after the action, or why it was refused.
 */
export function actOnCampaign(
  id: number,
  action: 'launch' | 'cancel',
  idempotencyKey: string = crypto.randomUUID(),
  fetchImpl: typeof fetch = fetch
) {
  return write(
    'POST',
    `/v1/admin/campaigns/${id}/${action}`,
    {},
    idempotencyKey,
    campaignSchema,
    fetchImpl
  );
}

/** Why the public unsubscribe did not go through. */
type UnsubscribeFailure = 'invalid_token' | 'unavailable' | TransportFailure;

/** The answer of a one-click unsubscribe: it worked, or why not. */
type UnsubscribeOutcome =
  { ok: true } | { ok: false; reason: UnsubscribeFailure };

/** A POST of the token of a link, without a session, to the unsubscribe of one kind of mail. */
async function postUnsubscribe(
  path: string,
  token: string,
  fetchImpl: typeof fetch
): Promise<UnsubscribeOutcome> {
  const answer = await call(
    fetchImpl,
    `${API_URL}${path}`,
    {
      method: 'POST',
      credentials: 'omit',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ token }),
    },
    TIMEOUT_MS
  );
  if (typeof answer === 'string') return { ok: false, reason: answer };
  const payload = await json(answer);
  if (answer.status === 400) return { ok: false, reason: 'invalid_token' };
  if (!answer.ok) return { ok: false, reason: 'unavailable' };
  return unsubscribeResultSchema.safeParse(payload).success
    ? { ok: true }
    : { ok: false, reason: 'invalid' };
}

/**
 * The one-click unsubscribe of the public page (T0.2): a POST with the token of the link, without
 * a session, so it works from any device. A malformed, forged or expired token reads as
 * `invalid_token`; any other refusal (the limit, the server) as `unavailable`.
 *
 * @param token - The token of the link.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns Whether the preference changed, or why not.
 */
export function unsubscribeByToken(
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<UnsubscribeOutcome> {
  return postUnsubscribe('/v1/campaigns/unsubscribe', token, fetchImpl);
}

/**
 * The same, for the back-in-stock alerts (FC 093): removes every alert of the account the token
 * names.
 *
 * @param token - The token of the link in the alert mail.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns Whether the alerts were removed, or why not.
 */
export function unsubscribeStockAlertsByToken(
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<UnsubscribeOutcome> {
  return postUnsubscribe('/v1/stock-alerts/unsubscribe', token, fetchImpl);
}
