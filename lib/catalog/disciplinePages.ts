/**
 * The discipline pages of the storefront (FC 091 F2, T2.4): one page per discipline at
 * `/disciplina/<slug>/` and `/en/discipline/<slug>/`, with its own title, description and
 * introduction, listing the products of the snapshot that belong to it, as their main discipline or
 * as any other (FC 114 T2.2), each one once.
 *
 * The seven disciplines of the menu always have a page, in menu order; a discipline the database
 * adds later (ADR 0007) gets one as soon as a product of it is published, after the seven. A page
 * with no products is a real page but asks not to be indexed (anti-thin-content): the route
 * marks it `noindex, follow` and the sitemap leaves it out until a product arrives.
 *
 * @module
 */
import { getMessages } from '@/app/i18n';
import { disciplines, isDiscipline, type Locale } from '@/lib/i18n/localeSet';
import type { Product } from '@/lib/api/catalogClient';
import { fill } from '@/lib/catalog/format';
import { disciplinesOf } from '@/lib/catalog/gridItem';
import type { CatalogSnapshot } from '@/lib/catalog/snapshot';
import { clampDescription } from '@/lib/seo/metaDescription';

/** One discipline page, in one language. */
export interface DisciplinePage {
  /** Discipline slug: the last segment of its path. */
  slug: string;
  /** Its name in this language. */
  name: string;
  /** Its products in the snapshot, in the order of the catalog. */
  products: Product[];
}

/**
 * Every discipline page of a language: the seven of the menu, then the other disciplines the
 * snapshot's products carry, sorted by name.
 *
 * @param snapshot - The catalog the build publishes.
 * @param locale - Language of the pages.
 */
export function disciplinePages(
  snapshot: CatalogSnapshot,
  locale: Locale
): DisciplinePage[] {
  const names = getMessages(locale).disciplines;
  const products = snapshot.products[locale];
  const productsOf = (slug: string) =>
    products.filter((product) =>
      disciplinesOf(product).some((discipline) => discipline.slug === slug)
    );
  const others = new Map<string, string>();
  for (const { slug, name } of products.flatMap(disciplinesOf)) {
    if (!isDiscipline(slug)) others.set(slug, name);
  }
  return [
    ...disciplines.map((slug) => ({
      slug,
      name: names[slug],
      products: productsOf(slug),
    })),
    ...[...others]
      .sort(([, a], [, b]) => a.localeCompare(b, locale))
      .map(([slug, name]) => ({ slug, name, products: productsOf(slug) })),
  ];
}

/**
 * Whether search engines may index a discipline page: only once it lists a product.
 *
 * @param page - A discipline page.
 */
export function isIndexableDiscipline(page: DisciplinePage): boolean {
  return page.products.length > 0;
}

/** What a discipline page says about itself. */
interface DisciplineCopy {
  /** Title of the page. */
  metaTitle: string;
  /** Meta description, 70 to 160 characters. */
  metaDescription: string;
  /** Introduction under the heading. */
  intro: string;
}

/**
 * The texts of a discipline page: the ones GrayMan approved for the seven (839_AN §2.2), or the
 * general ones with the discipline's name for a discipline added later.
 *
 * @param page - Slug and name of the discipline.
 * @param locale - Language of the page.
 */
export function disciplineCopy(
  page: Pick<DisciplinePage, 'slug' | 'name'>,
  locale: Locale
): DisciplineCopy {
  const texts = getMessages(locale).disciplinePage;
  if (isDiscipline(page.slug)) return texts.items[page.slug];
  const named = (text: string) => fill(text, { discipline: page.name });
  return {
    metaTitle: `${page.name} | YĒKORA`,
    metaDescription: clampDescription(named(texts.fallback.metaDescription)),
    intro: named(texts.fallback.intro),
  };
}
