/**
 * T1.1 J of FC 091 on one page of `out/`: every JSON-LD node is schema.org, a product page carries
 * exactly one `Product`, or one `ProductGroup` with its variants (FC 148), and its offer states the price, stock and return policy the page shows
 * the visitor. The visible facts are read from the rendered HTML: the price text of `data-price`
 * and the `data-availability` and `data-return-policy` marks of the product view.
 *
 * @module
 */
import { RETURN_WINDOW_DAYS } from '../account/returnRules';
import { routeFor } from '../routes';

const SCHEMA = 'https://schema.org';

type JsonNode = Record<string, unknown>;

function isNode(value: unknown): value is JsonNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** What the visitor sees on a product page. */
interface Visible {
  price: string | null;
  availability: string | null;
  returnPolicy: string | null;
}

function readVisible(html: string): Visible {
  const priceText = /data-price="true"[^>]*>([^<]*)/u.exec(html)?.[1] ?? '';
  // «$4,850.00 MXN» → «4850.00»: keep digits and the decimal point only.
  const amount = [...priceText]
    .filter((char) => char === '.' || (char >= '0' && char <= '9'))
    .join('');
  return {
    price: /^\d+\.\d{2}$/u.test(amount) ? amount : null,
    availability: /data-availability="(\w+)"/u.exec(html)?.[1] ?? null,
    returnPolicy: /data-return-policy="([\w-]+)"/u.exec(html)?.[1] ?? null,
  };
}

function failed(path: string, checks: [boolean, string][]): string[] {
  return checks.filter(([bad]) => bad).map(([, what]) => `${path}: ${what}`);
}

/**
 * Whether the policy is the one the page shows. A final sale states no days, since they depend on
 * the channel and on business days, and links the policy in the page's own language (FC 142 T2.4).
 */
function returnPolicyMatches(
  policy: unknown,
  shown: string | null,
  page: { path: string; origin: string }
): boolean {
  if (!isNode(policy) || policy.applicableCountry !== 'MX') return false;
  if (shown === 'final-sale')
    return (
      policy.returnPolicyCategory === `${SCHEMA}/MerchantReturnUnspecified` &&
      policy.merchantReturnDays === undefined &&
      policy.merchantReturnLink ===
        `${page.origin}${routeFor('shipping', page.path.startsWith('/en/') ? 'en' : 'es-MX')}`
    );
  return (
    shown === 'returnable' &&
    policy.returnPolicyCategory ===
      `${SCHEMA}/MerchantReturnFiniteReturnWindow` &&
    policy.merchantReturnDays === RETURN_WINDOW_DAYS
  );
}

function productProblems(
  path: string,
  url: string,
  product: JsonNode,
  shown: Visible,
  origin: string
): string[] {
  const offer = product.offers;
  if (!isNode(offer)) return [`${path}: Product without an offer`];
  return failed(path, [
    [
      typeof product.name !== 'string' || product.name === '',
      'Product without a name',
    ],
    [
      typeof product.sku !== 'string' || product.sku === '',
      'Product without a SKU',
    ],
    [product.url !== url || offer.url !== url, 'Product URL is not the page'],
    [
      shown.price === null || offer.price !== shown.price,
      `price ${String(offer.price)} is not the visible ${String(shown.price)}`,
    ],
    [offer.priceCurrency !== 'MXN', 'price is not in MXN'],
    [
      shown.availability === null ||
        offer.availability !== `${SCHEMA}/${shown.availability}`,
      'availability is not the visible one',
    ],
    [
      !returnPolicyMatches(offer.hasMerchantReturnPolicy, shown.returnPolicy, {
        path,
        origin,
      }),
      'return policy is not the visible one',
    ],
  ]);
}

/** Whether one variant of a family is sound, and its offer that of the page with it chosen. */
function isSoundVariant(
  variant: unknown,
  page: { path: string; url: string; origin: string },
  shownPolicy: string | null
): variant is JsonNode & { sku: string; offers: JsonNode } {
  if (!isNode(variant) || variant['@type'] !== 'Product') return false;
  const { name, sku, offers } = variant;
  if (typeof name !== 'string' || name === '') return false;
  if (typeof sku !== 'string' || sku === '' || !isNode(offers)) return false;
  const url = `${page.url}?sku=${sku}`;
  return (
    variant.url === url &&
    offers.url === url &&
    /^\d+\.\d{2}$/u.test(String(offers.price)) &&
    offers.priceCurrency === 'MXN' &&
    returnPolicyMatches(offers.hasMerchantReturnPolicy, shownPolicy, page)
  );
}

/**
 * The J problems of a family: its identity, what it varies by, each variant, and that the page
 * shows the lowest price that can be bought and whether any is left.
 */
function groupProblems(
  path: string,
  url: string,
  group: JsonNode,
  shown: Visible,
  origin: string
): string[] {
  const listed: unknown[] = Array.isArray(group.hasVariant)
    ? group.hasVariant
    : [];
  const variants = listed.filter((variant) =>
    isSoundVariant(variant, { path, url, origin }, shown.returnPolicy)
  );
  if (variants.length === 0 || variants.length !== listed.length)
    return [`${path}: ProductGroup without variants, or with an unsound one`];
  const inStock = variants.filter(
    ({ offers }) => offers.availability === `${SCHEMA}/InStock`
  );
  const counted = inStock.length > 0 ? inStock : variants;
  const lowest = Math.min(...counted.map(({ offers }) => Number(offers.price)));
  return failed(path, [
    [
      typeof group.name !== 'string' || group.name === '',
      'ProductGroup without a name',
    ],
    [
      typeof group.productGroupID !== 'string' || group.productGroupID === '',
      'ProductGroup without an id',
    ],
    [
      !Array.isArray(group.variesBy) || group.variesBy.length === 0,
      'ProductGroup does not say what it varies by',
    ],
    [group.url !== url, 'ProductGroup URL is not the page'],
    [
      new Set(variants.map(({ sku }) => sku)).size !== variants.length,
      'ProductGroup repeats a SKU',
    ],
    [
      shown.price === null || shown.price !== lowest.toFixed(2),
      `lowest price ${lowest.toFixed(2)} is not the visible ${String(shown.price)}`,
    ],
    [
      shown.availability !== (inStock.length > 0 ? 'InStock' : 'OutOfStock'),
      'availability is not the visible one',
    ],
  ]);
}

function breadcrumbProblems(
  path: string,
  trail: JsonNode,
  origin: string
): string[] {
  const steps = Array.isArray(trail.itemListElement)
    ? trail.itemListElement
    : [];
  const sound =
    steps.length > 0 &&
    steps.every(
      (step, index) =>
        isNode(step) &&
        step.position === index + 1 &&
        typeof step.name === 'string' &&
        (step.item === undefined ||
          (typeof step.item === 'string' && step.item.startsWith(origin)))
    );
  return sound
    ? []
    : [`${path}: BreadcrumbList is not a numbered trail of this site`];
}

/** One page as the audit reads it. */
interface AuditedPage {
  /** Its path. */
  path: string;
  /** Its absolute URL. */
  url: string;
  /** Its whole HTML. */
  html: string;
}

/**
 * The J problems of one page: nodes without schema.org context or type, a product page without
 * exactly one `Product` or `ProductGroup` (or one elsewhere), an offer that differs from what the page
 * shows, and a trail that is not numbered or leaves the site.
 *
 * @param page - Path, URL and HTML of the page.
 * @param blocks - The parsed contents of its JSON-LD scripts.
 * @param isProductPage - Whether the page is a product page.
 * @param origin - Origin of the site.
 */
export function jsonLdProblems(
  page: AuditedPage,
  blocks: readonly unknown[],
  isProductPage: boolean,
  origin: string
): string[] {
  const nodes = blocks.flatMap((block) =>
    Array.isArray(block) ? block : [block]
  );
  const problems = nodes.some(
    (node) =>
      !isNode(node) ||
      node['@context'] !== SCHEMA ||
      typeof node['@type'] !== 'string'
  )
    ? [`${page.path}: JSON-LD node without schema.org context or type`]
    : [];
  const typed = nodes.filter(isNode);
  const products = typed.filter(
    (node) => node['@type'] === 'Product' || node['@type'] === 'ProductGroup'
  );
  if (isProductPage && products.length !== 1)
    problems.push(`${page.path}: a product page needs exactly one Product`);
  if (!isProductPage && products.length > 0)
    problems.push(`${page.path}: Product outside a product page`);
  if (isProductPage && products.length === 1) {
    const [product] = products;
    const check =
      product['@type'] === 'ProductGroup' ? groupProblems : productProblems;
    problems.push(
      ...check(page.path, page.url, product, readVisible(page.html), origin)
    );
  }
  for (const trail of typed.filter(
    (node) => node['@type'] === 'BreadcrumbList'
  )) {
    problems.push(...breadcrumbProblems(page.path, trail, origin));
  }
  return problems;
}
