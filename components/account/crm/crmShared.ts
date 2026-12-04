'use client';

/**
 * What the parts of the CRM console share (FC 087): their words, how a refusal reads and a write
 * sent once per request.
 *
 * @module
 */
import type { Locale, Messages } from '@/app/i18n';
import type { CrmFailure } from '@/lib/api/crmClient';
import { useKeyedWrite } from '../consoleParts';

/** The words of the console (`account.crm`). */
type CrmTexts = Messages['account']['crm'];

/** What every part of the console reads. */
export interface CrmWords {
  texts: CrmTexts;
  pager: Messages['account']['cursorPager'];
  /** The name of each order status, for the recent orders of a card. */
  statuses: Messages['account']['statuses'];
  /** The word that introduces an example. */
  exampleLabel: string;
  locale: Locale;
}

/**
 * The words of a refusal: by its own name when the console knows it, the rest generic (a stale
 * cursor or an answer of the server alike).
 *
 * @param texts - `account.crm` texts.
 * @param reason - Why the request gave no usable answer.
 * @returns What to tell the person.
 */
export function failureText(texts: CrmTexts, reason: CrmFailure): string {
  return reason in texts.errors
    ? texts.errors[reason as keyof CrmTexts['errors']]
    : texts.errors.unknown;
}

/**
 * A write of the console, sent once per request (T2.7): the same key only for a repeat of what
 * got no answer.
 *
 * @param texts - `account.crm` texts.
 * @returns The write.
 */
export function useCrmWrite(texts: CrmTexts) {
  return useKeyedWrite((reason: CrmFailure) => failureText(texts, reason));
}
