'use client';

import { useEffect, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import { fill, formatMoney } from '@/lib/catalog/format';
import { fetchShownPrice, type ShownPrice } from '@/lib/catalog/livePrice';

/**
 * A price as the store shows it (FC 085 T2.8): while an offer is in force, the «Oferta» badge and
 * the regular price struck through, then the price with VAT and, in English, its USD reference.
 *
 * @param shown - The price to show.
 * @param locale - Language of the page.
 * @param messages - `catalog` texts.
 * @param large - The size of a product page instead of a card.
 */
export function OfferPrice({
  shown,
  locale,
  messages,
  large = false,
}: Readonly<{
  shown: ShownPrice;
  locale: Locale;
  messages: Messages['catalog'];
  large?: boolean;
}>) {
  const usd =
    locale === 'en' && shown.priceUsdCents !== null
      ? formatMoney(shown.priceUsdCents, 'USD', locale)
      : null;
  return (
    <div className="flex flex-col gap-1">
      {shown.regularPriceMxnCents !== null && (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-full bg-ocre px-2 py-0.5 font-semibold text-petroleo">
            {messages.offer.badge}
          </span>
          <s className="text-petroleo/80">
            {fill(messages.offer.regularPrice, {
              price: formatMoney(shown.regularPriceMxnCents, 'MXN', locale),
            })}
          </s>
        </p>
      )}
      <p
        data-price
        className={large ? 'text-3xl font-semibold' : 'text-lg font-semibold'}
      >
        {formatMoney(shown.priceMxnCents, 'MXN', locale)}{' '}
        <span className="text-xs font-normal text-petroleo/80">
          {messages.price.vatIncluded}
        </span>
      </p>
      {usd && (
        <p className="text-sm text-petroleo/80">
          {fill(messages.price.usdReference, { usd })}
        </p>
      )}
    </div>
  );
}

/**
 * The price of a product page: the one of the build at first, then the one in force once the
 * API confirms it (T2.10). An answer that does not come keeps the price of the build.
 *
 * @param slug - The product.
 * @param initial - The price of the build.
 * @param locale - Language of the page.
 * @param messages - `catalog` texts.
 */
export function LiveProductPrice({
  slug,
  initial,
  locale,
  messages,
}: Readonly<{
  slug: string;
  initial: ShownPrice;
  locale: Locale;
  messages: Messages['catalog'];
}>) {
  const [shown, setShown] = useState(initial);
  useEffect(() => {
    let current = true;
    void fetchShownPrice(slug, locale).then((live) => {
      if (current && live !== null) setShown(live);
    });
    return () => {
      current = false;
    };
  }, [slug, locale]);
  return <OfferPrice shown={shown} locale={locale} messages={messages} large />;
}
