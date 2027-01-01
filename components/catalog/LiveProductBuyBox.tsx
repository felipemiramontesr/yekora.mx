'use client';

import { Backpack } from 'lucide-react';
import type { Locale, Messages } from '@/app/i18n';
import { availabilityText } from '@/lib/catalog/format';
import { liveOffer } from '@/lib/catalog/gridItem';
import type { Availability } from '@/lib/catalog/liveCatalog';
import type { ShownPrice } from '@/lib/catalog/livePrice';
import { AddToCartButton } from '../cart/AddToCartButton';
import { Button } from '../ui/Button';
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

/** Props of {@link BuyBox}. */
interface BuyBoxProps {
  /** What would be bought, or null while a family waits for a choice (FC 148). */
  product: { slug: string; sku: string } | null;
  /** The page of the product, or that of its family with it chosen. */
  productPath: string;
  /** Its price and availability now; `isFrom` when it is the lowest of a family. */
  offer: { shown: ShownPrice; availability: Availability; isFrom?: boolean };
  /** Whether it is no longer on sale. */
  isRetired: boolean;
  /** Whether it accepts returns. */
  allowsReturn: boolean;
  /** What the button says while there is nothing chosen; a loose product never needs it. */
  chooseLabel?: string;
  /** The note under the price. */
  note: string;
  /** Language of the page. */
  locale: Locale;
  /** `catalog` texts. */
  messages: Messages['catalog'];
}

/**
 * The price, the availability, the return policy and the button to buy, of a product or of a family
 * (FC 148), whose button waits for the size or the color.
 */
export function BuyBox({
  product,
  productPath,
  offer: { shown, availability, isFrom = false },
  isRetired,
  allowsReturn,
  chooseLabel,
  note,
  locale,
  messages,
}: Readonly<BuyBoxProps>) {
  const inStock = availability !== 'none';
  const texts = messages.product;
  return (
    <>
      {/* LFPC 7 Bis: the stored price is the net price, VAT included (Ω, 073_AN). */}
      <div className="mt-8">
        {isFrom && <p className="text-sm">{messages.price.from}</p>}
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
        data-return-policy={allowsReturn ? 'returnable' : 'final-sale'}
      >
        {allowsReturn ? texts.returnable : texts.finalSale}
      </p>
      {product === null ? (
        <Button
          icon={Backpack}
          disabled
          variant="primary"
          className="mt-6 w-full sm:w-auto"
        >
          {chooseLabel}
        </Button>
      ) : (
        <AddToCartButton
          sku={product.sku}
          inStock={inStock}
          label={texts.addToCart}
          outOfStockLabel={texts.outOfStock}
        />
      )}
      {product !== null && !inStock && !isRetired && (
        <StockAlertButton
          key={product.slug}
          slug={product.slug}
          productPath={productPath}
          locale={locale}
          texts={texts}
        />
      )}
    </>
  );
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
  // T1.5: missing from a whole catalog is retired; from one cut short it says nothing.
  const isRetired = live?.complete === true && !live.entries.has(product.slug);
  return (
    <BuyBox
      product={product}
      productPath={productPath}
      offer={liveOffer({ slug: product.slug, ...built }, live)}
      isRetired={isRetired}
      allowsReturn={product.allowsReturn}
      note={note}
      locale={locale}
      messages={messages}
    />
  );
}
