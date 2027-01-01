'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import { availabilityText, fill, ratingIn } from '@/lib/catalog/format';
import { withLive, type GridItem } from '@/lib/catalog/gridItem';
import { OfferPrice } from './OfferPrice';
import { isFamilyWishlistAllowed } from '@/lib/catalog/familyRules';
import { WishlistButton } from './WishlistButton';
import { ProductVisual } from './ProductVisual';
import { useLiveView } from './useLiveView';

/**
 * The cards of the build with what is true now (FC 085 T2.10, FC 128): once it loads, the list
 * shows the price in force, the availability and the stars the API gives, so a card never keeps
 * an offer that ended or a product that sold out after the build. Without an answer the cards
 * of the build stay.
 *
 * @param built - The cards of the build.
 */
export function useLiveItems(built: readonly GridItem[]): readonly GridItem[] {
  const live = useLiveView();
  return useMemo(
    () => (live === null ? built : built.map((item) => withLive(item, live))),
    [built, live]
  );
}

/**
 * The stars of a card (FC 125 T1.1): «★ 4.3 (3)», read aloud as «4.3 de 5, 3 reseñas». Nothing
 * at all without published reviews: a product is never shown with zero stars (LFPC art. 32).
 */
function CardRating({
  rating,
  locale,
  texts,
}: Readonly<{
  rating: GridItem['rating'];
  locale: Locale;
  texts: Messages['catalog']['reviews'];
}>) {
  if (rating === undefined || rating.count <= 0) return null;
  const average = ratingIn(rating.average, locale);
  const count =
    rating.count === 1
      ? texts.countOne
      : fill(texts.countMany, { count: rating.count });
  return (
    <p className="text-sm">
      <span
        data-card-rating
        role="img"
        aria-label={`${fill(texts.average, { rating: average })}, ${count}`}
      >
        ★ {average} ({rating.count})
      </span>
    </p>
  );
}

/** Heading level of the product name on a card: one below the heading of its list. */
type CardHeading = 'h2' | 'h3';

/** Props of {@link ProductCard}. */
interface ProductCardProps {
  /** The card. */
  item: GridItem;
  /** Language of the page. */
  locale: Locale;
  /** Texts of the catalog. */
  messages: Messages['catalog'];
  /** Heading of the product name; `h2` by default. */
  heading?: CardHeading;
  /** How the photo loads; `lazy` by default (see {@link ProductVisual}). */
  loading?: 'eager' | 'lazy';
}

/**
 * One product of a listing: photo or pictogram, discipline, name, its stars when it has reviews
 * (FC 125), price and stock; the whole card links to the product page. A family is one card (FC 148):
 * «Desde $…» when its variants differ in price, and no heart, since what is saved is one variant.
 */
export function ProductCard({
  item,
  locale,
  messages,
  heading: Heading = 'h2',
  loading,
}: Readonly<ProductCardProps>) {
  return (
    // The heart is a sibling of the link, never inside it: a button cannot live in an anchor.
    <div className="relative h-full">
      <Link
        href={item.href}
        className="group flex h-full flex-col gap-4 rounded-xl border border-petroleo/15 bg-white/60 p-4 hover:border-petroleo/40"
      >
        <ProductVisual
          image={item.image}
          discipline={item.discipline}
          loading={loading}
        />
        <div className="flex flex-1 flex-col gap-2">
          <p className="text-xs uppercase tracking-wider text-petroleo/80">
            {item.disciplineName}
          </p>
          <Heading className="text-lg font-semibold group-hover:underline">
            {item.name}
          </Heading>
          <CardRating
            rating={item.rating}
            locale={locale}
            texts={messages.reviews}
          />
          <div className="mt-auto">
            {item.isFrom && <p className="text-sm">{messages.price.from}</p>}
            <OfferPrice
              shown={item.shown}
              locale={locale}
              messages={messages}
            />
          </div>
          <p className="text-sm">
            {availabilityText(messages.product, item.availability)}
          </p>
        </div>
      </Link>
      {isFamilyWishlistAllowed(item.variants !== undefined, false) && (
        <WishlistButton
          slug={item.slug}
          productPath={item.href}
          locale={locale}
          texts={messages.product}
          className="absolute right-6 top-6 shadow"
        />
      )}
    </div>
  );
}

/** Props of {@link ProductCards}. */
interface ProductCardsProps {
  /** Language of the page. */
  locale: Locale;
  /** The cards of the build, in the order shown. */
  items: readonly GridItem[];
  /** Texts of the catalog. */
  messages: Messages['catalog'];
  /** Heading of each product name. */
  heading?: CardHeading;
  /**
   * The list sits above the fold (FC 105 F3b): the first photo loads eagerly and first, as it is
   * the largest paint of the page; a lazy one waits for layout and delays it.
   */
  leadPhoto?: boolean;
  /** Cards in a row of a wide screen: 3 by default, 4 in the featured sections (FC 144). */
  columns?: 3 | 4;
}

/** The whole class of each width: Tailwind only keeps the ones it can read in the source. */
const COLUMNS = { 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4' } as const;

/**
 * A fixed list of product cards, without filters (FC 091 F2: a discipline page and the featured
 * sections of the home page). The static HTML carries every card; once the page loads, they
 * are confirmed against the API ({@link useLiveItems}).
 */
export function ProductCards({
  locale,
  items: built,
  messages,
  heading,
  leadPhoto = false,
  columns = 3,
}: Readonly<ProductCardsProps>) {
  const items = useLiveItems(built);
  return (
    <ul className={`mt-6 grid gap-6 sm:grid-cols-2 ${COLUMNS[columns]}`}>
      {items.map((item, index) => (
        <li key={item.slug}>
          <ProductCard
            item={item}
            locale={locale}
            messages={messages}
            heading={heading}
            loading={leadPhoto && index === 0 ? 'eager' : 'lazy'}
          />
        </li>
      ))}
    </ul>
  );
}
