'use client';

import { ChevronDown, List, MessageSquare, RotateCw, Star } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import type { Product } from '@/lib/api/catalogClient';
import { listProductReviews } from '@/lib/api/reviewsClient';
import { fill, ratingIn } from '@/lib/catalog/format';
import { reviewPolicyPath } from '@/lib/routes';
import { dateTimeFormat } from '@/lib/i18n/intlCache';
import { Button } from '../ui/Button';
import { useLiveView } from './useLiveView';

/** One published review, as the snapshot and the API give it. */
type Review = NonNullable<Product['reviewSummary']>['recentReviews'][number];

/** The star filters, from the best rating down. */
const STARS = [5, 4, 3, 2, 1] as const;

/** Props of {@link ProductReviews}. */
interface ProductReviewsProps {
  /** The product or the family. */
  slug: string;
  /** The variants of a family (FC 148): each carries the stars of the whole family. */
  variants?: readonly string[];
  /** Language of the page. */
  locale: Locale;
  /** `catalog.reviews` texts. */
  texts: Messages['catalog']['reviews'];
  /** What the snapshot knows of its published reviews; absent while it has none. */
  summary: Product['reviewSummary'];
}

/** What the list shows now and how it got there. */
interface ListState {
  /** The star filter, or null for all. */
  rating: number | null;
  /** The reviews on screen. */
  items: Review[];
  /** Where the next page starts, or null at the end (or before the first request). */
  cursor: string | null;
  /** Whether there are more to ask for. */
  hasMore: boolean;
  /** Where the last request stands. */
  phase: 'idle' | 'loading' | 'failed';
}

/** A review date, always in UTC so the build and the browser write the same day. */
function dayIn(iso: string, locale: Locale): string {
  return dateTimeFormat(locale, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(iso));
}

/** The five stars of a rating, drawn once and read as one phrase. */
function Stars({ rating, label }: Readonly<{ rating: number; label: string }>) {
  const whole = Math.round(rating);
  return (
    <span role="img" aria-label={label} className="text-lg tracking-wide">
      {'★'.repeat(whole)}
      {'☆'.repeat(5 - whole)}
    </span>
  );
}

/**
 * The reviews of a product (FC 094 F2). The summary and the latest reviews are the ones of the
 * snapshot, drawn into the static page, so what the structured data states (T1.3 V) is exactly
 * what is on it. Once the page loads, a summary that is no longer that one is replaced by the one
 * of now, the same the cards show, and the list by its first page (FC 128). The star filter and «Ver más» ask the API
 * and replace or extend the list. In a family each review says which size or color was bought (FC
 * 148). The visitor never sees an author but the first name and initial.
 */
export function ProductReviews({
  slug,
  variants,
  locale,
  texts,
  summary,
}: Readonly<ProductReviewsProps>) {
  const recent = summary?.recentReviews ?? [];
  const [state, setState] = useState<ListState>({
    rating: null,
    items: recent,
    cursor: null,
    hasMore: (summary?.reviewCount ?? 0) > recent.length,
    phase: 'idle',
  });

  // Once the visitor asks for something, the list already comes from the API: it is theirs.
  const hasAsked = useRef(false);

  /** Asks the API for one page and puts it on screen. */
  const load = useCallback(
    async (rating: number | null, cursor: string | null) => {
      hasAsked.current = true;
      setState((current) => ({ ...current, rating, phase: 'loading' }));
      const answer = await listProductReviews(slug, {
        ...(rating === null ? {} : { rating }),
        ...(cursor === null ? {} : { cursor }),
      });
      if (!answer.ok) {
        setState((current) => ({ ...current, phase: 'failed' }));
        return;
      }
      const { items, nextCursor, hasMore } = answer.data;
      setState((current) => ({
        rating,
        items: cursor === null ? items : [...current.items, ...items],
        cursor: nextCursor,
        hasMore,
        phase: 'idle',
      }));
    },
    [slug]
  );

  const built = summary && {
    average: summary.averageRating,
    count: summary.reviewCount,
  };
  // A family shares the whole live catalog its choice asks for: one request (FC 148).
  const live = useLiveView(variants === undefined ? slug : undefined);
  const now = (variants ?? [slug])
    .map((one) => live?.entries.get(one))
    .find((entry) => entry !== undefined);
  const shown = now === undefined ? built : now.rating;
  const hasChanged =
    shown !== undefined &&
    (shown.average !== built?.average || shown.count !== built.count);
  useEffect(() => {
    if (hasChanged && !hasAsked.current) void load(null, null);
  }, [hasChanged, load]);

  const countText = (count: number) =>
    count === 1 ? texts.countOne : fill(texts.countMany, { count });
  const starsLabel = (n: number) => fill(texts.stars, { n });
  const filterName = (n: number) =>
    n === 1 ? texts.filterOne : fill(texts.filterMany, { n });

  return (
    <section
      aria-labelledby="product-reviews"
      className="mt-12 border-t border-petroleo/15 pt-8"
    >
      <h2 id="product-reviews" className="text-2xl font-semibold">
        {texts.title}
      </h2>
      {shown === undefined ? (
        <p className="mt-3 flex items-center gap-2">
          <MessageSquare aria-hidden="true" focusable="false" size={18} />
          {texts.empty}
        </p>
      ) : (
        <>
          <p className="mt-3 flex flex-wrap items-center gap-3">
            <Stars
              rating={shown.average}
              label={starsLabel(Math.round(shown.average))}
            />
            <strong>
              {fill(texts.average, {
                rating: ratingIn(shown.average, locale),
              })}
            </strong>
            <span>{countText(shown.count)}</span>
          </p>
          <fieldset className="mt-4 flex flex-wrap gap-2">
            <legend className="sr-only">{texts.filterLabel}</legend>
            <Button
              icon={List}
              type="button"
              aria-pressed={state.rating === null}
              onClick={() => void load(null, null)}
              variant={state.rating === null ? 'primary' : 'secondary'}
            >
              {texts.filterAll}
            </Button>
            {STARS.map((n) => (
              <Button
                icon={Star}
                key={n}
                type="button"
                aria-pressed={state.rating === n}
                onClick={() => void load(n, null)}
                variant={state.rating === n ? 'primary' : 'secondary'}
              >
                {filterName(n)}
              </Button>
            ))}
          </fieldset>
          {state.phase === 'loading' && <output>{texts.loading}</output>}
          {state.phase === 'failed' && (
            <p role="alert" className="mt-4">
              {texts.error}{' '}
              <Button
                icon={RotateCw}
                type="button"
                onClick={() => void load(state.rating, state.cursor)}
                variant="link"
              >
                {texts.retry}
              </Button>
            </p>
          )}
          {state.phase === 'idle' && state.items.length === 0 && (
            <p className="mt-4 flex items-center gap-2">
              <MessageSquare aria-hidden="true" focusable="false" size={18} />
              {texts.noneForFilter}
            </p>
          )}
          <ul className="mt-6 flex flex-col gap-6">
            {state.items.map((review) => (
              <li key={review.id} className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-3">
                  <Stars
                    rating={review.rating}
                    label={starsLabel(review.rating)}
                  />
                  <strong>{review.title}</strong>
                </div>
                <p className="text-sm text-petroleo/80">
                  {review.displayName} · {dayIn(review.createdAt, locale)} ·{' '}
                  <span>{texts.verified}</span>
                </p>
                {review.variant && (
                  <p className="text-sm">
                    {fill(texts.bought, { variant: review.variant[locale] })}
                  </p>
                )}
                <p className="whitespace-pre-line leading-relaxed">
                  {review.body}
                </p>
              </li>
            ))}
          </ul>
          {state.hasMore && state.phase === 'idle' && (
            <Button
              icon={ChevronDown}
              type="button"
              onClick={() => void load(state.rating, state.cursor)}
              variant="secondary"
              className="mt-6"
            >
              {texts.showMore}
            </Button>
          )}
        </>
      )}
      <p className="mt-6 text-sm">
        <Link
          href={reviewPolicyPath(locale)}
          className="underline underline-offset-4"
        >
          {texts.policyLink}
        </Link>
      </p>
    </section>
  );
}
