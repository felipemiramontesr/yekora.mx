import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { Locale } from '@/app/i18n';
import {
  findFamily,
  findProduct,
  loadSnapshot,
  productParams,
} from '@/lib/catalog/snapshot';
import { productMetadata } from '@/lib/seo/routeMetadata';
import { FamilyView } from '../views/FamilyView';
import { ProductView } from '../views/ProductView';

/** Route params of a product page. */
interface ProductPageProps {
  /** `{ slug }`, a Promise in Next 15. */
  params: Promise<{ slug: string }>;
}

/**
 * The `[slug]` route of one language: one prerendered page per loose product of the snapshot and one
 * per family, which holds all its variants (FC 148).
 * Both languages share it, so the two page files only bind a locale.
 *
 * An empty catalog prerenders the placeholder slug only (Next's export needs at least one
 * param); that page is a 404 marked noindex, and the build deletes it from out/
 * (scripts/pruneCatalogPlaceholder.ts), so no URL of it is ever published.
 *
 * @param locale - Language of the route.
 * @returns `generateStaticParams`, `generateMetadata` and the page component.
 */
export function productRoute(locale: Locale) {
  return {
    generateStaticParams: () => productParams(loadSnapshot(), locale),
    generateMetadata: async ({
      params,
    }: ProductPageProps): Promise<Metadata> => {
      const { slug } = await params;
      const snapshot = loadSnapshot();
      const page = findFamily(snapshot, locale, slug);
      // A family is described by itself and shared with the first photo of its first variant.
      const product = page
        ? { ...page.variants[0], ...page.family }
        : findProduct(snapshot, locale, slug);
      return product
        ? productMetadata(product, locale)
        : { robots: { index: false, follow: false } };
    },
    Page: async function ProductPage({ params }: ProductPageProps) {
      const snapshot = loadSnapshot();
      const { slug } = await params;
      const page = findFamily(snapshot, locale, slug);
      if (page)
        return (
          <FamilyView
            locale={locale}
            page={page}
            exchangeRate={snapshot.exchangeRate}
          />
        );
      const product = findProduct(snapshot, locale, slug);
      if (!product) notFound();
      return (
        <ProductView
          locale={locale}
          product={product}
          exchangeRate={snapshot.exchangeRate}
        />
      );
    },
  };
}
