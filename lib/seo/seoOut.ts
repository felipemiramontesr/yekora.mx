/**
 * Audit of the static export for FC 091 T1.1: reads the HTML of every page, the sitemap and
 * robots.txt the build wrote, and works out the five inputs of the gate with the reason behind
 * each failure. `scripts/verifySeoOut.ts` feeds it the files of `out/`.
 *
 * @module
 */
import { jsonLdProblems } from './jsonLdAudit';
import { evaluateReviewJsonLdTruth } from './seoGate';
import { isDescriptionInRange } from './metaDescription';
import { type SeoStaticInputs } from './seoGate';

/** One page of the export: its URL path (ending in `/`) and its HTML. */
export interface OutPage {
  /** Path the page is served at, e.g. `/catalogo/arnes/`. */
  path: string;
  /** The whole document. */
  html: string;
}

/** What the head of a page declares to search engines. */
interface PageHead {
  /** Text of `<title>`, or null. */
  title: string | null;
  /** `meta name="description"`, or null. */
  description: string | null;
  /** `link rel="canonical"`, or null. */
  canonical: string | null;
  /** `meta name="robots"`, or null. */
  robots: string | null;
  /** `link rel="alternate" hreflang` by language. */
  hreflang: Record<string, string>;
  /** `meta property="og:*"` and `meta name="twitter:*"`, by key. */
  social: Record<string, string>;
  /** Raw contents of each `script type="application/ld+json"`. */
  jsonLd: string[];
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&quot;': '"',
  '&#x27;': "'",
  '&#39;': "'",
  '&lt;': '<',
  '&gt;': '>',
};

function decode(text: string): string {
  return text.replace(/&(?:amp|quot|#x27|#39|lt|gt);/gu, (m) => ENTITIES[m]);
}

function attributes(tag: string): Record<string, string> {
  const found: Record<string, string> = {};
  let eq = tag.indexOf('="');
  while (eq >= 0) {
    const close = tag.indexOf('"', eq + 2);
    if (close < 0) break;
    const name = tag.slice(tag.lastIndexOf(' ', eq) + 1, eq);
    found[name.toLowerCase()] = decode(tag.slice(eq + 2, close));
    eq = tag.indexOf('="', close + 1);
  }
  return found;
}

/**
 * Reads what the `<head>` of a document declares.
 *
 * @param html - A whole HTML document.
 */
function readHead(html: string): PageHead {
  const start = html.indexOf('<head');
  const end = html.indexOf('</head>');
  const head = start >= 0 && end > start ? html.slice(start, end) : '';
  const title = /<title>([^<]*)<\/title>/u.exec(head);
  const result: PageHead = {
    title: title ? decode(title[1]) : null,
    description: null,
    canonical: null,
    robots: null,
    hreflang: {},
    social: {},
    jsonLd: [],
  };
  for (const [tag] of head.matchAll(/<(?:meta|link)\b[^>]*>/gu)) {
    const a = attributes(tag);
    const key = a.name ?? a.property ?? '';
    const href = a.href ?? null;
    const content = a.content ?? null;
    if (a.rel === 'canonical') result.canonical = href;
    else if (a.rel === 'alternate' && a.hreflang && href)
      result.hreflang[a.hreflang] = href;
    else if (key === 'description') result.description = content;
    else if (key === 'robots') result.robots = content;
    else if (content !== null && /^(?:og|twitter):/u.test(key))
      result.social[key] = content;
  }
  for (const [, body] of html.matchAll(
    /<script type="application\/ld\+json">([^<]*)<\/script>/gu
  )) {
    result.jsonLd.push(body);
  }
  return result;
}

/**
 * Whether a page asks not to be indexed.
 *
 * @param head - What the page declares.
 */
function isNoindex(head: PageHead): boolean {
  return head.robots?.includes('noindex') ?? false;
}

/** The Open Graph and Twitter keys every indexable page must declare. */
const REQUIRED_SOCIAL = [
  'og:title',
  'og:description',
  'og:url',
  'og:type',
  'og:site_name',
  'og:locale',
  'og:image',
  'twitter:card',
] as const;

/** A page with what its head declares. */
interface ReadPage {
  path: string;
  url: string;
  html: string;
  head: PageHead;
}

/**
 * Key of a text within its language: two language versions of one page may share a title (a
 * product name is not translated), two pages of the same language may not.
 */
function inLanguage(path: string, text: string): string {
  return `${path.startsWith('/en/') ? 'en' : 'es-MX'}
${text}`;
}

function duplicates(values: (string | null)[]): Set<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const value of values) {
    if (value === null) continue;
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return repeated;
}

function textProblems(
  { path, head }: ReadPage,
  repeatedTitles: Set<string>,
  repeatedDescriptions: Set<string>
): string[] {
  const problems: string[] = [];
  if (!head.title) problems.push(`${path}: no title`);
  else if (repeatedTitles.has(inLanguage(path, head.title)))
    problems.push(`${path}: title shared with another page`);
  if (!head.description || !isDescriptionInRange(head.description))
    problems.push(`${path}: description missing or outside 70–160`);
  else if (repeatedDescriptions.has(inLanguage(path, head.description)))
    problems.push(`${path}: description shared with another page`);
  return problems;
}

function linkProblems(
  { path, url, head }: ReadPage,
  byUrl: Map<string, ReadPage>
): string[] {
  const problems: string[] = [];
  if (head.canonical !== url) problems.push(`${path}: canonical is not itself`);
  for (const language of ['es-MX', 'en', 'x-default']) {
    if (!head.hreflang[language])
      problems.push(`${path}: no hreflang ${language}`);
  }
  if (!Object.values(head.hreflang).includes(url))
    problems.push(`${path}: hreflang does not include itself`);
  for (const alternate of Object.values(head.hreflang)) {
    const other = byUrl.get(alternate);
    if (!other) problems.push(`${path}: hreflang to a missing page`);
    else if (!Object.values(other.head.hreflang).includes(url))
      problems.push(`${path}: hreflang not returned by ${other.path}`);
  }
  return problems;
}

function socialProblems({ path, url, head }: ReadPage): string[] {
  const problems = REQUIRED_SOCIAL.filter((key) => !head.social[key]).map(
    (key) => `${path}: no ${key}`
  );
  if (head.social['og:url'] && head.social['og:url'] !== url)
    problems.push(`${path}: og:url is not the canonical`);
  return problems;
}

function pageProblems(
  page: ReadPage,
  byUrl: Map<string, ReadPage>,
  repeatedTitles: Set<string>,
  repeatedDescriptions: Set<string>
): string[] {
  return [
    ...textProblems(page, repeatedTitles, repeatedDescriptions),
    ...linkProblems(page, byUrl),
    ...socialProblems(page),
  ];
}

function sitemapProblems(sitemapXml: string, urls: string[]): string[] {
  const listed = [...sitemapXml.matchAll(/<loc>([^<]*)<\/loc>/gu)].map(
    ([, loc]) => decode(loc)
  );
  const problems = [...duplicates(listed)].map(
    (url) => `sitemap: ${url} listed twice`
  );
  const expected = new Set(urls);
  for (const url of listed) {
    if (!expected.has(url)) problems.push(`sitemap: ${url} is not indexable`);
  }
  const present = new Set(listed);
  for (const url of urls) {
    if (!present.has(url)) problems.push(`sitemap: ${url} missing`);
  }
  return problems;
}

function robotsProblems(
  robotsTxt: string,
  indexablePaths: string[],
  privatePrefixes: readonly string[],
  sitemapUrl: string
): string[] {
  const lines = robotsTxt.split(/\r?\n/u).map((line) => line.trim());
  const disallowed = lines
    .filter((line) => line.toLowerCase().startsWith('disallow:'))
    .map((line) => line.slice('disallow:'.length).trim())
    .filter((path) => path !== '');
  const problems: string[] = [];
  if (!lines.some((line) => line.toLowerCase() === 'user-agent: *'))
    problems.push('robots: no rule for every user agent');
  for (const prefix of privatePrefixes) {
    if (!disallowed.includes(prefix))
      problems.push(`robots: ${prefix} not blocked`);
  }
  for (const path of indexablePaths) {
    if (disallowed.some((prefix) => path.startsWith(prefix)))
      problems.push(`robots: blocks the indexable page ${path}`);
  }
  if (!lines.includes(`Sitemap: ${sitemapUrl}`))
    problems.push('robots: sitemap not declared');
  return problems;
}

const RATING_TYPES = new Set(['AggregateRating', 'Review']);

function hasRatings(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasRatings);
  if (value === null || typeof value !== 'object') return false;
  return Object.entries(value).some(
    ([key, inner]) =>
      key === 'aggregateRating' ||
      key === 'review' ||
      (key === '@type' && RATING_TYPES.has(String(inner))) ||
      hasRatings(inner)
  );
}

/** The reviews a Product node states, as the audit reads them. */
interface StatedReviews {
  /** The count of the AggregateRating. */
  count: number;
  /** The average of the AggregateRating. */
  average: number;
  /** Review nodes: body and the name of the author. */
  reviews: { body: string; author: string }[];
}

function statedReviews(value: unknown): StatedReviews | null {
  const node = (Array.isArray(value) ? value : [value]).find(
    (item) =>
      item !== null && typeof item === 'object' && 'aggregateRating' in item
  ) as
    | {
        aggregateRating?: { reviewCount?: unknown; ratingValue?: unknown };
        review?: { reviewBody?: unknown; author?: { name?: unknown } }[];
      }
    | undefined;
  const rating = node?.aggregateRating;
  if (typeof rating?.reviewCount !== 'number') return null;
  return {
    count: rating.reviewCount,
    average: Number(rating.ratingValue),
    reviews: (node?.review ?? []).map((review) => ({
      body: String(review.reviewBody),
      author: typeof review.author?.name === 'string' ? review.author.name : '',
    })),
  };
}

/**
 * T1.3 for one JSON-LD block: C, V and S against the HTML of its page.
 *
 * @param text - The raw JSON-LD of the block, as written in the page.
 * @param value - That block, parsed.
 * @param html - The whole page.
 */
function reviewVerdict(text: string, value: unknown, html: string) {
  const stated = statedReviews(value);
  const visible = decode(html.replaceAll(/<script[^>]*>[^<]*<\/script>/gu, ''));
  return evaluateReviewJsonLdTruth({
    hasPublishedReviews: stated !== null && stated.count > 0,
    visibleInHtml:
      stated !== null &&
      [String(stated.average), String(stated.average).replace('.', ',')].some(
        (shown) => visible.includes(shown)
      ) &&
      visible.includes(String(stated.count)) &&
      stated.reviews.every(({ body }) => visible.includes(body)),
    sanitizedAndMinimal:
      !/[<>&]/u.test(text) &&
      (stated?.reviews ?? []).every(({ author }) => author.length > 0),
  });
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/** Result of the audit: the inputs of T1.1 and every reason behind a false one. */
interface SeoOutAudit {
  /** M, S, R, J and N as the export shows them. */
  inputs: SeoStaticInputs;
  /** One line per problem found, empty when everything holds. */
  problems: string[];
  /** URLs of the indexable pages found. */
  indexable: string[];
}

/** What the audit reads from the export. */
interface SeoOutFiles {
  /** Every page of the export. */
  pages: OutPage[];
  /** Contents of sitemap.xml, or null if missing. */
  sitemapXml: string | null;
  /** Contents of robots.txt, or null if missing. */
  robotsTxt: string | null;
}

/** What the audit checks the export against. */
interface SeoOutExpectations {
  /** Origin of the canonical URLs. */
  origin: string;
  /** Path prefixes robots.txt must block. */
  privatePrefixes: readonly string[];
  /** URL robots.txt must declare as the sitemap. */
  sitemapUrl: string;
  /** Paths whose sub-folders are product pages (`/catalogo/`, `/en/catalog/`). */
  productPrefixes: readonly string[];
}

/**
 * Works out M, S, R, J and N of T1.1 from the files of the export.
 *
 * @param files - Pages, sitemap.xml and robots.txt of `out/`.
 * @param expected - Origin, private prefixes and sitemap URL.
 */
export function auditSeoOut(
  files: SeoOutFiles,
  expected: SeoOutExpectations
): SeoOutAudit {
  const { pages, sitemapXml, robotsTxt } = files;
  const { origin, privatePrefixes, sitemapUrl, productPrefixes } = expected;
  const read: ReadPage[] = pages.map(({ path, html }) => ({
    path,
    url: `${origin}${path}`,
    html,
    head: readHead(html),
  }));
  const indexable = read.filter(({ head }) => !isNoindex(head));
  const byUrl = new Map(indexable.map((page) => [page.url, page]));
  const repeatedTitles = duplicates(
    indexable.map(({ path, head }) =>
      head.title === null ? null : inLanguage(path, head.title)
    )
  );
  const repeatedDescriptions = duplicates(
    indexable.map(({ path, head }) =>
      head.description === null ? null : inLanguage(path, head.description)
    )
  );
  const metadata = indexable.flatMap((page) =>
    pageProblems(page, byUrl, repeatedTitles, repeatedDescriptions)
  );
  const urls = indexable.map(({ url }) => url);
  const sitemap =
    sitemapXml === null
      ? ['sitemap: sitemap.xml missing']
      : sitemapProblems(sitemapXml, urls);
  const robots =
    robotsTxt === null
      ? ['robots: robots.txt missing']
      : robotsProblems(
          robotsTxt,
          indexable.map(({ path }) => path),
          privatePrefixes,
          sitemapUrl
        );
  const blocks = read.flatMap(({ path, head }) =>
    head.jsonLd.map((text) => ({ path, text, parsed: parseJson(text) }))
  );
  const parsedBlocks = blocks.flatMap(({ path, parsed }) =>
    parsed.ok ? [{ path, value: parsed.value }] : []
  );
  const isProductPage = (path: string) =>
    productPrefixes.some(
      (prefix) => path.startsWith(prefix) && path.length > prefix.length
    );
  const jsonLd = [
    ...blocks
      .filter(({ parsed }) => !parsed.ok)
      .map(({ path }) => `${path}: JSON-LD is not valid JSON`),
    ...indexable.flatMap((page) =>
      jsonLdProblems(
        page,
        parsedBlocks
          .filter(({ path }) => path === page.path)
          .map(({ value }) => value),
        isProductPage(page.path),
        origin
      )
    ),
  ];
  const htmlOf = new Map(read.map((page) => [page.path, page.html]));
  const ratings = blocks.flatMap(({ path, text, parsed }) =>
    parsed.ok &&
    hasRatings(parsed.value) &&
    !(
      isProductPage(path) &&
      reviewVerdict(text, parsed.value, htmlOf.get(path) as string).certified
    )
      ? [`${path}: JSON-LD carries a rating or review`]
      : []
  );
  return {
    inputs: {
      metadataValid: metadata.length === 0,
      sitemapExactMatch: sitemap.length === 0,
      robotsValid: robots.length === 0,
      jsonLdValidAndConsistent: jsonLd.length === 0,
      noRatingsPresent: ratings.length === 0,
    },
    problems: [...metadata, ...sitemap, ...robots, ...jsonLd, ...ratings],
    indexable: urls,
  };
}
