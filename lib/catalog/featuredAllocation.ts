/**
 * Who appears in «Destacados por disciplina» of the home page (FC 144, K-149): up to
 * {@link FEATURED_PER_DISCIPLINE} products per discipline and no product twice in the section.
 *
 * It runs once per build over the snapshot and is a pure function: the same catalog on the same
 * day of Mexico City gives the same answer, in both languages. Three steps, in this order:
 *
 * 1. What a person featured by hand takes its place first (T1.1).
 * 2. Every discipline still empty gets one product, by maximum bipartite matching (Kuhn). Giving
 *    each discipline its best product in turn could leave empty one whose only product was already
 *    taken; the matching moves that product and gives the other discipline a different one.
 * 3. The remaining places are filled one at a time, always for the discipline with fewest
 *    products (T1.2), so that none reaches four while another waits for its second.
 *
 * A family of products takes one place, whatever its variants, and is featured by hand as a whole (FC
 * 148).
 *
 * A discipline with nothing left to show is not in the answer: its page, its entry of the menu and
 * its card stay where they are.
 *
 * @module
 */
import type { Family, Product } from '@/lib/api/catalogClient';
import { disciplines } from '@/lib/i18n/localeSet';
import { judgeAutoCandidate, judgeManualPin } from './featuredGates';
import { disciplinesOf, listedProducts, type ListedProduct } from './gridItem';

/** Most products a discipline shows (GrayMan, 2026-12-30). */
const FEATURED_PER_DISCIPLINE = 4;

/** A discipline while the products are being shared out. */
interface Place<Page> {
  /** The page the caller gave. */
  page: Page;
  /** What it shows so far, in the order it will show it. */
  chosen: ListedProduct[];
}

/** A discipline and the products the home page features in it, one at least. */
interface FeaturedDiscipline<Page> {
  /** The page the caller gave. */
  page: Page;
  /** Its products: first the ones featured by hand, then the rest. */
  products: ListedProduct[];
}

/** Text by code unit, which no language of the machine that builds can change. */
function byText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * The order of the products (T0.2): best average first, then most reviews, then newest, then slug.
 * One without reviews counts as zero, and one from a snapshot without dates as the oldest. The
 * slug is unique, so two products never tie.
 */
function compareFeaturedRank(a: Product, b: Product): number {
  return (
    (b.reviewSummary?.averageRating ?? 0) -
      (a.reviewSummary?.averageRating ?? 0) ||
    (b.reviewSummary?.reviewCount ?? 0) - (a.reviewSummary?.reviewCount ?? 0) ||
    byText(b.createdAt ?? '', a.createdAt ?? '') ||
    byText(a.slug, b.slug)
  );
}

/**
 * The place of a discipline in the menu; the ones the database added later go after the seven, by
 * slug and not by name, which would differ between languages.
 */
function compareMenu(a: { slug: string }, b: { slug: string }): number {
  const place = ({ slug }: { slug: string }) => {
    const index = (disciplines as readonly string[]).indexOf(slug);
    return index === -1 ? disciplines.length : index;
  };
  return place(a) - place(b) || byText(a.slug, b.slug);
}

/** Whether a discipline can take one more. */
const hasRoom = (place: { chosen: readonly Product[] }): boolean =>
  place.chosen.length < FEATURED_PER_DISCIPLINE;

/**
 * Step 2: one product for each empty discipline, for as many of them as any sharing could reach.
 *
 * @param empty - The empty disciplines, in the order they choose.
 * @param candidates - What each one could show, best first.
 * @returns The discipline each chosen product goes to.
 */
function matchEmpty<P extends Place<unknown>>(
  empty: readonly P[],
  candidates: (place: P) => readonly ListedProduct[]
): Map<ListedProduct, P> {
  const owners = new Map<ListedProduct, P>();
  /** Gives `place` a product, moving another discipline to its next one when it has to. */
  function reach(place: P, seen: Set<ListedProduct>): boolean {
    for (const product of candidates(place)) {
      if (seen.has(product)) continue;
      seen.add(product);
      const owner = owners.get(product);
      if (owner === undefined || reach(owner, seen)) {
        owners.set(product, place);
        return true;
      }
    }
    return false;
  }
  for (const place of empty) reach(place, new Set());
  return owners;
}

/**
 * Shares the products out among the disciplines of the home page.
 *
 * @param pages - The disciplines, in any order; the answer goes in the order of the menu.
 * @param products - The catalog, in one language.
 * @param today - The day it is in Mexico City (`YYYY-MM-DD`), for the end dates.
 * @param families - The families of that catalog, in the same language.
 * @returns The disciplines with something to show, each with one to four products.
 */
export function allocateFeaturedProducts<Page extends { slug: string }>(
  pages: readonly Page[],
  products: readonly Product[],
  today: string,
  families: readonly Family[] = []
): FeaturedDiscipline<Page>[] {
  const ranked = listedProducts(products, families)
    .toSorted(compareFeaturedRank)
    .map((product) => ({
      product,
      slugs: new Set(disciplinesOf(product).map(({ slug }) => slug)),
    }));
  const places = pages
    .toSorted(compareMenu)
    .map((page): Place<Page> => ({ page, chosen: [] }));
  const used = new Set<ListedProduct>();

  const put = (place: Place<Page>, product: ListedProduct) => {
    place.chosen.push(product);
    used.add(product);
  };
  const candidatesOf = (place: Place<Page>) =>
    ranked
      .filter(
        ({ product, slugs }) =>
          slugs.has(place.page.slug) &&
          judgeAutoCandidate(
            product.inStock,
            used.has(product),
            hasRoom(place)
          ) === 'AUTO_CANDIDATE_ELIGIBLE'
      )
      .map(({ product }) => product);
  /** The disciplines that can still take a product, the scarcest first; the menu breaks ties. */
  const waiting = () =>
    places
      .map((place) => ({ place, candidates: candidatesOf(place) }))
      .filter(({ candidates }) => candidates.length > 0)
      .sort((a, b) => a.candidates.length - b.candidates.length);

  // Step 1. A fifth one featured in the same discipline stays free for the next steps.
  for (const place of places) {
    for (const { product, slugs } of ranked) {
      const { slug } = place.page;
      const { featuredDiscipline, featuredUntil } = product;
      const verdict = judgeManualPin(
        featuredDiscipline === slug && slugs.has(slug),
        product.inStock,
        featuredUntil == null || featuredUntil >= today,
        hasRoom(place)
      );
      if (verdict === 'MANUAL_PIN_PLACED') put(place, product);
    }
  }

  // Step 2.
  const empty = waiting().filter(({ place }) => place.chosen.length === 0);
  const lists = new Map(
    empty.map(({ place, candidates }) => [place, candidates])
  );
  const owners = matchEmpty(
    [...lists.keys()],
    (place) => lists.get(place) as ListedProduct[]
  );
  for (const [product, place] of owners) put(place, product);

  // Step 3. `toSorted` keeps the order of `waiting` between disciplines with as many products.
  const nextTurn = () =>
    waiting()
      .toSorted((a, b) => a.place.chosen.length - b.place.chosen.length)
      .at(0);
  for (let turn = nextTurn(); turn !== undefined; turn = nextTurn())
    put(turn.place, turn.candidates[0]);

  return places
    .filter(({ chosen }) => chosen.length > 0)
    .map(({ page, chosen }) => ({ page, products: chosen }));
}
