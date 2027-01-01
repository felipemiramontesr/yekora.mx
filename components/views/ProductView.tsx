import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { getMessages, type Locale, type Messages } from '@/app/i18n';
import type { ExchangeRate, Product } from '@/lib/api/catalogClient';
import { priceNote } from '@/lib/catalog/format';
import { builtAvailability, shownPriceOf } from '@/lib/catalog/livePrice';
import { disciplinePath, productPath, routeFor } from '@/lib/routes';
import { breadcrumbLd, type JsonLdNode, productLd } from '@/lib/seo/jsonLd';
import type { Crumb } from '@/lib/ui/breadcrumbsGate';
import { LiveProductBuyBox } from '../catalog/LiveProductBuyBox';
import { ProductReviews } from '../catalog/ProductReviews';
import { ProductGallery } from '../catalog/ProductGallery';
import { WishlistButton } from '../catalog/WishlistButton';
import { PageTrail } from '../PageTrail';
import { JsonLd } from '../seo/JsonLd';

/** Props of {@link ProductFrame}. */
interface ProductFrameProps {
  /** Language of the page. */
  locale: Locale;
  /** What the page is of: a loose product or a family (FC 148). */
  product: Pick<Product, 'slug' | 'name' | 'discipline' | 'disciplineName'>;
  /** What search engines read of it. */
  jsonLd: JsonLdNode;
  /** What the snapshot knows of its published reviews. */
  summary: Product['reviewSummary'];
  /** The slugs of the variants of a family. */
  variants?: readonly string[];
  /** The photos and the purchase. */
  children: ReactNode;
}

/**
 * What the page of a product and that of a family have around: the structured data, the trail, the
 * way back to the catalog and the reviews.
 */
export function ProductFrame({
  locale,
  product,
  jsonLd,
  summary,
  variants,
  children,
}: Readonly<ProductFrameProps>) {
  const { catalog, breadcrumbs } = getMessages(locale);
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
      <JsonLd data={[jsonLd, breadcrumbLd(locale, steps)]} />
      <PageTrail locale={locale} steps={steps} />
      <Link
        href={routeFor('catalog', locale)}
        className="tap-target gap-2 text-sm underline-offset-4 hover:underline"
      >
        <ArrowLeft aria-hidden="true" size={18} />
        {catalog.product.back}
      </Link>
      {children}
      {/* FC 094: the reviews the snapshot holds are drawn here, so the JSON-LD above is true. */}
      <ProductReviews
        slug={product.slug}
        variants={variants}
        locale={locale}
        texts={catalog.reviews}
        summary={summary}
      />
    </article>
  );
}

/**
 * The facts of a product: its discipline, its brand and its properties.
 *
 * @param product - The product, or what a family says of all its variants.
 * @param texts - `catalog.product` texts.
 */
export function ProductFacts({
  product,
  texts,
}: Readonly<{
  product: Pick<Product, 'disciplineName' | 'brandName' | 'properties'>;
  texts: Messages['catalog']['product'];
}>) {
  return (
    <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">
      <div className="flex gap-2">
        <dt className="font-semibold">{texts.discipline}:</dt>
        <dd>{product.disciplineName}</dd>
      </div>
      {product.brandName && (
        <div className="flex gap-2">
          <dt className="font-semibold">{texts.brand}:</dt>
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
  );
}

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
 * Page body of a loose product, shared by `/catalogo/<slug>/` and `/en/catalog/<slug>/`: gallery with
 * its thumbnails and viewer (FC 117; or the discipline pictogram), name, discipline, brand and
 * properties, price in MXN (plus the USD reference in English, and the offer in force, FC 085),
 * availability and description. A family has its own (FamilyView, FC 148).
 */
export function ProductView({
  locale,
  product,
  exchangeRate,
}: Readonly<ProductViewProps>) {
  const { catalog } = getMessages(locale);
  return (
    <ProductFrame
      locale={locale}
      product={product}
      jsonLd={productLd(product, locale)}
      summary={product.reviewSummary}
    >
      <div className="mt-6 grid gap-10 md:grid-cols-2">
        <ProductGallery
          images={product.images}
          discipline={product.discipline}
          name={product.name}
          texts={catalog.product.gallery}
        />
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
          <ProductFacts product={product} texts={catalog.product} />
          {/* FC 128: drawn here with the values of the build, then with the ones of now. */}
          <LiveProductBuyBox
            product={{
              slug: product.slug,
              sku: product.sku,
              allowsReturn: product.allowsReturn,
            }}
            built={{
              shown: shownPriceOf(product),
              availability: builtAvailability(product),
            }}
            productPath={productPath(product.slug, locale)}
            note={priceNote(catalog.price, exchangeRate, locale)}
            locale={locale}
            messages={catalog}
          />
          <p className="mt-6 whitespace-pre-line leading-relaxed">
            {product.description}
          </p>
          <p className="mt-8 text-xs text-petroleo/80">
            {catalog.product.sku}: {product.sku}
          </p>
        </div>
      </div>
    </ProductFrame>
  );
}
