'use client';

import type { Locale, Messages } from '@/app/i18n';
import { availabilityText } from '@/lib/catalog/format';
import type { Availability } from '@/lib/catalog/liveCatalog';
import type { ShownPrice } from '@/lib/catalog/livePrice';
import { AddToCartButton } from '../cart/AddToCartButton';
import { OfferPrice } from './OfferPrice';
import { StockAlertButton } from './StockAlertButton';
import { useLiveView } from './useLiveView';

/** Props of {@link LiveProductBuyBox}. */
interface LiveProductBuyBoxProps {
  /** The product: its slug, its SKU and whether it accepts returns. */
  product: { slug: string; sku: string; allowsReturn: boolean };
  /** The price and the availability of the build, which the static page shows. */
  built: { shown: ShownPrice; availability: Availability };
  /** The page of the product. */
  productPath: string;
  /** The note under the price. */
  note: string;
  /** Language of the page. */
  locale: Locale;
  /** `catalog` texts. */
  messages: Messages['catalog'];
}

/**
 * What a product page says to buy it (FC 128): price, availability, return policy and the button.
 * The static page carries the ones of the build; once the page loads, the price in force and the
 * availability of now replace them. A product that is no longer on sale shows as sold out,
 * without the alert, since it is not expected back.
 */
export function LiveProductBuyBox({
  product,
  built,
  productPath,
  note,
  locale,
  messages,
}: Readonly<LiveProductBuyBoxProps>) {
  const live = useLiveView(product.slug);
  const now = live?.entries.get(product.slug);
  // T1.5: missing from a whole catalog is retired; from one cut short it says nothing.
  const isRetired = live?.complete === true && now === undefined;
  const shown = now?.shown ?? built.shown;
  const availability = isRetired
    ? 'none'
    : (now?.availability ?? built.availability);
  const inStock = availability !== 'none';
  const texts = messages.product;
  return (
    <>
      {/* LFPC 7 Bis: the stored price is the net price, VAT included (Ω, 073_AN). */}
      <div className="mt-8">
        <OfferPrice shown={shown} locale={locale} messages={messages} large />
      </div>
      <p className="mt-2 text-sm text-petroleo/80">{note}</p>
      {/* data-availability and data-return-policy let T1.1 J compare the JSON-LD with this
          page (scripts/verifySeoOut.ts). */}
      <p
        className="mt-6 font-semibold"
        data-availability={inStock ? 'InStock' : 'OutOfStock'}
      >
        {availabilityText(texts, availability)}
      </p>
      <p
        className="mt-2 text-sm text-petroleo/80"
        data-return-policy={product.allowsReturn ? 'returnable' : 'final-sale'}
      >
        {product.allowsReturn ? texts.returnable : texts.finalSale}
      </p>
      <AddToCartButton
        sku={product.sku}
        inStock={inStock}
        label={texts.addToCart}
        outOfStockLabel={texts.outOfStock}
      />
      {!inStock && !isRetired && (
        <StockAlertButton
          slug={product.slug}
          productPath={productPath}
          locale={locale}
          texts={texts}
        />
      )}
    </>
  );
}
