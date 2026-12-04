'use client';

/**
 * What the parts of the campaigns console share (FC 088): their words, how a refusal reads and a
 * write sent once per request.
 *
 * @module
 */
import type { Locale, Messages } from '@/app/i18n';
import type { CampaignFailure } from '@/lib/api/campaignsClient';
import { useKeyedWrite } from '../consoleParts';

/** The words of the console (`account.campaigns`). */
type CampaignTexts = Messages['account']['campaigns'];

/** What every part of the console reads. */
export interface CampaignWords {
  texts: CampaignTexts;
  /** The name of each CRM segment, shared with the CRM console. */
  segments: Messages['account']['crm']['segments'];
  pager: Messages['account']['cursorPager'];
  /** The word that introduces an example. */
  exampleLabel: string;
  locale: Locale;
}

/**
 * The words of a refusal: by its own name when the console knows it, the rest generic (a stale
 * cursor or an answer of the server alike).
 *
 * @param texts - `account.campaigns` texts.
 * @param reason - Why the request gave no usable answer.
 * @returns What to tell the person.
 */
export function failureText(
  texts: CampaignTexts,
  reason: CampaignFailure
): string {
  return reason in texts.errors
    ? texts.errors[reason as keyof CampaignTexts['errors']]
    : texts.errors.unknown;
}

/**
 * A write of the console, sent once per request (T2.7): the same key only for a repeat of what
 * got no answer, a new one for a new intent.
 *
 * @param texts - `account.campaigns` texts.
 * @returns The write.
 */
export function useCampaignWrite(texts: CampaignTexts) {
  return useKeyedWrite((reason: CampaignFailure) => failureText(texts, reason));
}
