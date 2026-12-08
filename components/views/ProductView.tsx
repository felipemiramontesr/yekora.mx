import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { getMessages, type Locale } from '@/app/i18n';
import type { ExchangeRate, Product } from '@/lib/api/catalogClient';
import { priceNote } from '@/lib/catalog/format';
import { shownPriceOf } from '@/lib/catalog/livePrice';
import { disciplinePath, productPath, routeFor } from '@/lib/routes';
import { breadcrumbLd, productLd } from '@/lib/seo/jsonLd';
import type { Crumb } from '@/lib/ui/breadcrumbsGate';
import { AddToCartButton } from '../cart/AddToCartButton';
import { LiveProductPrice } from '../catalog/OfferPrice';
import { ProductReviews } from '../catalog/ProductReviews';
import { ProductVisual } from '../catalog/ProductVisual';
import { StockAlertButton } from '../catalog/StockAlertButton';
import { WishlistButton } from '../catalog/WishlistButton';
import { PageTrail } from '../PageTrail';
import { JsonLd } from '../seo/JsonLd';

/** Props of {@link ProductView}. */
interface ProductViewProps {
  /** Language of the page. */
  locale: Locale;
  /** The product, in that language. */
  product: Product;
  /** FIX of the USD reference, or null. */
  exchangeRate: ExchangeRate | null;
}

/**
 * Product page body, shared by `/catalogo/<slug>/` and `/en/catalog/<slug>/`: gallery (or the
 * discipline pictogram), name, discipline, brand and properties, price in MXN (plus the USD reference in
 * English, and the offer in force, FC 085), availability and description.
 */
export function ProductView({
  locale,
  product,
  exchangeRate,
}: Readonly<ProductViewProps>) {
  const { catalog, breadcrumbs } = getMessages(locale);
  const gallery = product.images.length > 0 ? product.images : [null];
  const steps: Crumb[] = [
    { label: breadcrumbs.catalog, href: routeFor('catalog', locale) },
    {
      label: product.disciplineName,
      href: disciplinePath(product.discipline, locale),
    },
    { label: product.name },
  ];
  return (
    <article className="mx-auto max-w-adaptive px-4 py-12">
      {/* FC 091 F1: the product with the offer this page shows, and its trail. */}
      <JsonLd
        data={[productLd(product, locale), breadcrumbLd(locale, steps)]}
      />
      <PageTrail locale={locale} steps={steps} />
      <Link
        href={routeFor('catalog', locale)}
        className="tap-target gap-2 text-sm underline-offset-4 hover:underline"
      >
        <ArrowLeft aria-hidden="true" size={18} />
        {catalog.product.back}
      </Link>
      <div className="mt-6 grid gap-10 md:grid-cols-2">
        <div className="flex flex-col gap-4">
          {gallery.map((image, index) => (
            <ProductVisual
              key={image?.path ?? 'pictogram'}
              image={image}
              discipline={product.discipline}
              loading={index === 0 ? 'eager' : 'lazy'}
            />
          ))}
        </div>
        <div>
          <div className="flex items-start justify-between gap-4">
            <h1 className="text-3xl font-semibold md:text-4xl">
              {product.name}
            </h1>
            {/* FC 093: the heart keeps its 44×44 px from the first paint, so it shifts nothing. */}
            <WishlistButton
              slug={product.slug}
              productPath={productPath(product.slug, locale)}
              locale={locale}
              texts={catalog.product}
              className="shrink-0 border border-petroleo/30"
            />
          </div>
          <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <div className="flex gap-2">
              <dt className="font-semibold">{catalog.product.discipline}:</dt>
              <dd>{product.disciplineName}</dd>
            </div>
            {product.brandName && (
              <div className="flex gap-2">
                <dt className="font-semibold">{catalog.product.brand}:</dt>
                <dd>{product.brandName}</dd>
              </div>
            )}
            {/* The properties of the product, as the store set them (FC 048): «group: value». */}
            {product.properties.map((property) => (
              <div
                key={`${property.groupCode}-${property.valueCode}`}
                className="flex gap-2"
              >
                <dt className="font-semibold">{property.groupName}:</dt>
                <dd>{property.valueName}</dd>
              </div>
            ))}
          </dl>
          {/* LFPC 7 Bis: the stored price is the net price, VAT included (Ω, 073_AN). FC 085
              T2.10: the price of the build, confirmed against the API once the page loads. */}
          <div className="mt-8">
            <LiveProductPrice
              slug={product.slug}
              initial={shownPriceOf(product)}
              locale={locale}
              messages={catalog}
            />
          </div>
          <p className="mt-2 text-sm text-petroleo/80">
            {priceNote(catalog.price, exchangeRate, locale)}
          </p>
          {/* data-availability and data-return-policy let T1.1 J compare the JSON-LD with this
              page (scripts/verifySeoOut.ts). */}
          <p
            className="mt-6 font-semibold"
            data-availability={product.inStock ? 'InStock' : 'OutOfStock'}
          >
            {product.inStock
              ? catalog.product.inStock
              : catalog.product.outOfStock}
          </p>
          <p
            className="mt-2 text-sm text-petroleo/80"
            data-return-policy={
              product.allowsReturn ? 'returnable' : 'final-sale'
            }
          >
            {product.allowsReturn
              ? catalog.product.returnable
              : catalog.product.finalSale}
          </p>
          <AddToCartButton
            sku={product.sku}
            inStock={product.inStock}
            label={catalog.product.addToCart}
            outOfStockLabel={catalog.product.outOfStock}
          />
          {!product.inStock && (
            <StockAlertButton
              slug={product.slug}
              productPath={productPath(product.slug, locale)}
              locale={locale}
              texts={catalog.product}
            />
          )}
          <p className="mt-6 whitespace-pre-line leading-relaxed">
            {product.description}
          </p>
          <p className="mt-8 text-xs text-petroleo/80">
            {catalog.product.sku}: {product.sku}
          </p>
        </div>
      </div>
      {/* FC 094: the reviews the snapshot holds are drawn here, so the JSON-LD above is true. */}
      <ProductReviews
        slug={product.slug}
        locale={locale}
        texts={catalog.reviews}
        summary={product.reviewSummary}
      />
    </article>
  );
}
