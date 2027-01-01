import type { Messages } from '@/app/i18n';
import type {
  CatalogFailure,
  CatalogRefusal,
} from '@/lib/api/catalogAdminClient';
import { fill } from '@/lib/catalog/format';

/** `account.catalog` texts. */
export type CatalogTexts = Messages['account']['catalog'];

/**
 * The message of a refusal: the console names each catalog code; anything else is generic. A property
 * whose products have two active values says how many, when the API counted them (FC 147).
 *
 * @param texts - `account.catalog` texts.
 * @param reason - Why the API gave no answer.
 * @param productCount - How many products to correct first, if the refusal said it.
 * @returns The sentence to show.
 */
export function catalogFailureText(
  texts: CatalogTexts,
  reason: CatalogFailure,
  productCount?: number
): string {
  if (reason === 'CAT_FACET_GROUP_MULTI_VALUE' && productCount !== undefined) {
    const { multiValueOne, multiValueCount } = texts.facets;
    return fill(productCount === 1 ? multiValueOne : multiValueCount, {
      n: String(productCount),
    });
  }
  return reason in texts.errors
    ? texts.errors[reason as keyof CatalogTexts['errors']]
    : texts.errors.unknown;
}

/**
 * The message of a link that gave no photo (FC 115): a page that is not a photo says how to copy
 * the address of one, and the rest reads as any other refusal.
 *
 * @param texts - `account.catalog` texts.
 * @param reason - Why the API gave no photo.
 * @returns The sentence to show.
 */
export function linkFailureText(
  texts: CatalogTexts,
  reason: CatalogFailure
): string {
  return reason === 'MEDIA_UNSAFE_TYPE'
    ? texts.media.link.notPhoto
    : catalogFailureText(texts, reason);
}

/**
 * The message of a refusal about a family (FC 148): the variant the API names and why, or the same
 * words as any other refusal.
 *
 * @param texts - `account.catalog` texts.
 * @param refusal - What the API answered.
 * @returns The sentence to show.
 */
export function familyFailureText(
  texts: CatalogTexts,
  refusal: CatalogRefusal
): string {
  const { reason, variant } = refusal;
  const { rejected, nameTooLong } = texts.families;
  if (reason === 'CAT_COMPOSITE_NAME_TOO_LONG' && variant)
    return fill(nameTooLong, { sku: variant.sku });
  return reason === 'CAT_FAMILY_MEMBER_REJECTED' && variant?.reason
    ? fill(rejected[variant.reason], { sku: variant.sku })
    : catalogFailureText(texts, reason);
}
