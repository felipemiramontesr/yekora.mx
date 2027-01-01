import Link from 'next/link';
import { getMessages, type Locale } from '@/app/i18n';
import type { ExchangeRate } from '@/lib/api/catalogClient';
import {
  disciplineCopy,
  type DisciplinePage,
} from '@/lib/catalog/disciplinePages';
import { fill, priceNote } from '@/lib/catalog/format';
import { gridItem, listedProducts } from '@/lib/catalog/gridItem';
import { disciplinePath, routeFor } from '@/lib/routes';
import { breadcrumbLd, collectionLd } from '@/lib/seo/jsonLd';
import type { Crumb } from '@/lib/ui/breadcrumbsGate';
import { ProductCards } from '../catalog/ProductCards';
import { PageTrail } from '../PageTrail';
import { JsonLd } from '../seo/JsonLd';

/** Props of {@link DisciplineView}. */
interface DisciplineViewProps {
  /** Language of the page. */
  locale: Locale;
  /** The discipline, with its products in that language. */
  page: DisciplinePage;
  /** FIX of the USD reference, or null. */
  exchangeRate: ExchangeRate | null;
}

/**
 * Discipline page body (FC 091 F2), shared by `/disciplina/<slug>/` and `/en/discipline/<slug>/`:
 * the trail, the discipline as heading, its introduction and its products, whose prices are
 * confirmed against the API once the page loads. With no products yet it says so and points to
 * the whole catalog.
 */
export function DisciplineView({
  locale,
  page,
  exchangeRate,
}: Readonly<DisciplineViewProps>) {
  const { catalog, breadcrumbs, disciplinePage } = getMessages(locale);
  const { intro } = disciplineCopy(page, locale);
  // One card per family (FC 148).
  const products = listedProducts(page.products);
  const steps: Crumb[] = [
    { label: breadcrumbs.catalog, href: routeFor('catalog', locale) },
    { label: page.name },
  ];
  return (
    <div className="mx-auto max-w-adaptive px-4 py-16">
      {/* FC 091 F2: the products this page lists and its trail. */}
      <JsonLd
        data={[
          collectionLd(
            { name: page.name, path: disciplinePath(page.slug, locale) },
            products,
            locale
          ),
          breadcrumbLd(locale, steps),
        ]}
      />
      <PageTrail locale={locale} steps={steps} />
      <h1 className="mt-4 text-4xl font-semibold">{page.name}</h1>
      <p className="mt-4 max-w-3xl text-lg text-petroleo/80">{intro}</p>
      {products.length === 0 ? (
        <div
          data-discipline-empty
          className="mt-10 flex flex-col items-start gap-4"
        >
          <p>{fill(disciplinePage.empty, { discipline: page.name })}</p>
          <Link
            href={routeFor('catalog', locale)}
            className="inline-flex min-h-11 items-center rounded-md border border-petroleo px-5 font-semibold"
          >
            {catalog.filters.seeAll}
          </Link>
        </div>
      ) : (
        <>
          <p className="mt-4 text-sm text-petroleo/80">
            {priceNote(catalog.price, exchangeRate, locale)}
          </p>
          <ProductCards
            locale={locale}
            items={products.map((product) => gridItem(product, locale))}
            messages={catalog}
            leadPhoto
          />
        </>
      )}
    </div>
  );
}
