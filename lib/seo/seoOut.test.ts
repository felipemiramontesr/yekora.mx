import { describe, expect, it } from 'vitest';
import { routeFor } from '../routes';
import { auditSeoOut, type OutPage } from './seoOut';

const REQUIRED_SOCIAL = [
  'og:title',
  'og:description',
  'og:url',
  'og:type',
  'og:site_name',
  'og:locale',
  'og:image',
  'twitter:card',
];

const ORIGIN = 'https://yekora.mx';
const EXPECT = {
  origin: ORIGIN,
  privatePrefixes: ['/carrito/', '/en/cart/'],
  sitemapUrl: `${ORIGIN}/sitemap.xml`,
  productPrefixes: ['/catalogo/', '/en/catalog/'],
};

interface PageSpec {
  path: string;
  other: string;
  title?: string;
  description?: string;
  canonical?: string;
  robots?: string;
  social?: Record<string, string>;
  jsonLd?: string[];
}

const DESCRIPTION = (n: number) =>
  `Descripción ${n} de una página que tiene suficientes caracteres para entrar al rango.`;

function html(spec: PageSpec): string {
  const url = `${ORIGIN}${spec.path}`;
  const es = spec.path.startsWith('/en/') ? spec.other : spec.path;
  const en = spec.path.startsWith('/en/') ? spec.path : spec.other;
  const social = spec.social ?? {
    ...Object.fromEntries(REQUIRED_SOCIAL.map((key) => [key, 'x'])),
    'og:url': url,
  };
  const tags = [
    spec.title === undefined ? '' : `<title>${spec.title}</title>`,
    spec.description === undefined
      ? ''
      : `<meta name="description" content="${spec.description}"/>`,
    `<link rel="canonical" href="${spec.canonical ?? url}"/>`,
    `<link rel="alternate" hrefLang="es-MX" href="${ORIGIN}${es}"/>`,
    `<link rel="alternate" hrefLang="en" href="${ORIGIN}${en}"/>`,
    `<link rel="alternate" hrefLang="x-default" href="${ORIGIN}${es}"/>`,
    spec.robots ? `<meta name="robots" content="${spec.robots}"/>` : '',
    ...Object.entries(social).map(([key, value]) =>
      key.startsWith('og:')
        ? `<meta property="${key}" content="${value}"/>`
        : `<meta name="${key}" content="${value}"/>`
    ),
  ].join('');
  const ld = (spec.jsonLd ?? [])
    .map((body) => `<script type="application/ld+json">${body}</script>`)
    .join('');
  return `<!DOCTYPE html><html><head>${tags}</head><body>${ld}</body></html>`;
}

function pair(n: number, overrides: Partial<PageSpec> = {}): OutPage[] {
  const es = `/p${n}/`;
  const en = `/en/p${n}/`;
  return [
    {
      path: es,
      html: html({
        path: es,
        other: en,
        title: `Página ${n}`,
        description: DESCRIPTION(n),
        ...overrides,
      }),
    },
    {
      path: en,
      html: html({
        path: en,
        other: es,
        title: `Page ${n}`,
        description: `${DESCRIPTION(n)} (en)`,
      }),
    },
  ];
}

const urlEntry = (path: string) => `<url><loc>${ORIGIN}${path}</loc></url>`;
const sitemap = (paths: string[]) =>
  `<urlset>${paths.map(urlEntry).join('')}</urlset>`;
const ROBOTS = `User-Agent: *\nAllow: /\nDisallow: /carrito/\nDisallow: /en/cart/\n\nSitemap: ${ORIGIN}/sitemap.xml\n`;

const privatePage: OutPage = {
  path: '/carrito/',
  html: html({
    path: '/carrito/',
    other: '/en/cart/',
    title: 'Carrito',
    robots: 'noindex, nofollow',
  }),
};

function audit(
  pages: OutPage[],
  sitemapXml: string | null = sitemap(['/p1/', '/en/p1/']),
  robotsTxt: string | null = ROBOTS
) {
  return auditSeoOut({ pages, sitemapXml, robotsTxt }, EXPECT);
}

describe('reading the head of a page', () => {
  it('decodes the entities Next writes before measuring a description', () => {
    const encoded = `${'d'.repeat(154)}&amp;&quot;&#x27;&#39;&lt;&gt;`;
    const pages = pair(1, { description: encoded });
    expect(audit(pages).problems).toEqual([]);
  });

  it('reads only the head, and survives broken or partial tags', () => {
    const odd: OutPage = {
      path: '/odd/',
      html: '<html><head><title>Odd</title><link rel="canonical"/><link rel="alternate" hrefLang="en"/><link rel="alternate" href="/x"/><meta property="og:title"/><meta content="lonely"/><meta name="description" content="open></head><body><meta name="description" content="body only"/></body></html>',
    };
    const problems = audit([odd]).problems;
    expect(problems).toEqual(
      expect.arrayContaining([
        '/odd/: description missing or outside 70–160',
        '/odd/: canonical is not itself',
        '/odd/: no hreflang en',
        '/odd/: no og:title',
      ])
    );
    const headless: OutPage = { path: '/nada/', html: '<p>no head</p>' };
    expect(audit([headless]).problems).toContain('/nada/: no title');
  });
});

describe('auditSeoOut (FC 091 T1.1)', () => {
  it('certifies a sound export and ignores noindex pages', () => {
    const result = audit([...pair(1), privatePage]);
    expect(result.problems).toEqual([]);
    expect(result.indexable).toEqual([`${ORIGIN}/p1/`, `${ORIGIN}/en/p1/`]);
    expect(Object.values(result.inputs).every(Boolean)).toBe(true);
  });

  it('M: names missing titles and descriptions, and ones repeated within a language', () => {
    const pages = [
      ...pair(1, { title: undefined, description: 'corta' }),
      ...pair(2),
      ...pair(3, { title: 'Página 2', description: DESCRIPTION(2) }),
      // A product name is not translated: both language versions may share it.
      ...pair(4, { title: 'Page 4' }),
    ];
    const result = audit(pages, sitemap(pages.map(({ path }) => path)));
    expect(result.inputs.metadataValid).toBe(false);
    expect(result.problems).toEqual([
      '/p1/: no title',
      '/p1/: description missing or outside 70–160',
      '/p2/: title shared with another page',
      '/p2/: description shared with another page',
      '/p3/: title shared with another page',
      '/p3/: description shared with another page',
    ]);
  });

  it('M: names a wrong canonical, missing or one-way hreflang and missing cards', () => {
    const lonely: OutPage = {
      path: '/solo/',
      html: html({
        path: '/solo/',
        other: '/en/missing/',
        title: 'Solo',
        description: DESCRIPTION(9),
        canonical: `${ORIGIN}/otro/`,
        social: { 'og:url': `${ORIGIN}/otro/` },
      }),
    };
    const oneWay: OutPage = {
      path: '/en/p1/',
      html: html({
        path: '/en/p1/',
        other: '/p7/',
        title: 'Page 1',
        description: `${DESCRIPTION(1)} (en)`,
      }),
    };
    const result = audit([pair(1)[0], oneWay, lonely]);
    expect(result.problems).toEqual(
      expect.arrayContaining([
        '/solo/: canonical is not itself',
        '/solo/: hreflang to a missing page',
        '/solo/: no og:title',
        '/solo/: og:url is not the canonical',
        '/p1/: hreflang not returned by /en/p1/',
        '/en/p1/: hreflang to a missing page',
      ])
    );
    const bare: OutPage = {
      path: '/bare/',
      html: '<html><head><title>Bare</title></head></html>',
    };
    expect(audit([bare]).problems).toEqual(
      expect.arrayContaining([
        '/bare/: no hreflang es-MX',
        '/bare/: hreflang does not include itself',
      ])
    );
  });

  it('S: names pages missing from the sitemap, extra ones and repeated ones', () => {
    const result = audit(pair(1), sitemap(['/p1/', '/p1/', '/carrito/']));
    expect(result.inputs.sitemapExactMatch).toBe(false);
    expect(result.problems).toEqual([
      `sitemap: ${ORIGIN}/p1/ listed twice`,
      `sitemap: ${ORIGIN}/carrito/ is not indexable`,
      `sitemap: ${ORIGIN}/en/p1/ missing`,
    ]);
    expect(audit(pair(1), null).problems).toEqual([
      'sitemap: sitemap.xml missing',
    ]);
  });

  it('R: needs every private prefix blocked, no indexable one, a rule for all and the sitemap', () => {
    const result = audit(
      pair(1),
      undefined,
      'User-agent: googlebot\nDisallow: /p1/\nDisallow:\n'
    );
    expect(result.inputs.robotsValid).toBe(false);
    expect(result.problems).toEqual([
      'robots: no rule for every user agent',
      'robots: /carrito/ not blocked',
      'robots: /en/cart/ not blocked',
      'robots: blocks the indexable page /p1/',
      'robots: sitemap not declared',
    ]);
    expect(audit(pair(1), undefined, null).problems).toEqual([
      'robots: robots.txt missing',
    ]);
  });

  it('J and N: refuses JSON-LD that is not JSON or not schema.org, and any rating or review', () => {
    const ctx = '"@context":"https://schema.org"';
    const pages = [
      ...pair(1, {
        jsonLd: [
          `{${ctx},"@type":"Thing"}`,
          '{broken',
          `[{${ctx},"@type":"Thing","aggregateRating":{}}]`,
        ],
      }),
      ...pair(2, { jsonLd: [`{${ctx},"@type":"Thing","review":[]}`] }),
      ...pair(3, {
        jsonLd: [
          `{${ctx},"@type":"Thing","@graph":[{"@type":"Review"}],"n":null}`,
        ],
      }),
      ...pair(4, { jsonLd: ['{"@type":"Thing"}'] }),
    ];
    const result = audit(pages, sitemap(pages.map(({ path }) => path)));
    expect(result.inputs.jsonLdValidAndConsistent).toBe(false);
    expect(result.inputs.noRatingsPresent).toBe(false);
    expect(result.problems).toEqual([
      '/p1/: JSON-LD is not valid JSON',
      '/p4/: JSON-LD node without schema.org context or type',
      '/p1/: JSON-LD carries a rating or review',
      '/p2/: JSON-LD carries a rating or review',
      '/p3/: JSON-LD carries a rating or review',
    ]);
  });

  it('J: checks the Product of a product page against what the page shows', () => {
    const offer = {
      '@type': 'Offer',
      url: `${ORIGIN}/catalogo/arnes/`,
      price: '4850.00',
      priceCurrency: 'MXN',
      availability: 'https://schema.org/InStock',
      hasMerchantReturnPolicy: {
        applicableCountry: 'MX',
        returnPolicyCategory: 'https://schema.org/MerchantReturnUnspecified',
        merchantReturnLink: `${ORIGIN}${routeFor('shipping', 'es-MX')}`,
      },
    };
    const productPage = (price: string): OutPage => ({
      path: '/catalogo/arnes/',
      html: html({
        path: '/catalogo/arnes/',
        other: '/en/catalog/arnes/',
        title: 'Arnés',
        description: DESCRIPTION(5),
        jsonLd: [
          JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'Product',
            name: 'Arnés',
            sku: 'A-1',
            url: `${ORIGIN}/catalogo/arnes/`,
            offers: offer,
          }),
        ],
      }).replace(
        '<body>',
        `<body><p data-price="true" class="x">${price}<!-- --> <span>IVA</span></p><p data-availability="InStock"></p><p data-return-policy="final-sale"></p>`
      ),
    });
    const english: OutPage = {
      path: '/en/catalog/arnes/',
      html: html({
        path: '/en/catalog/arnes/',
        other: '/catalogo/arnes/',
        title: 'Harness',
        description: `${DESCRIPTION(5)} (en)`,
      }),
    };
    const paths = ['/catalogo/arnes/', '/en/catalog/arnes/'];
    expect(
      audit([productPage('$4,850.00 MXN'), english], sitemap(paths)).problems
    ).toEqual(['/en/catalog/arnes/: a product page needs exactly one Product']);
    expect(
      audit([productPage('$4,800.00 MXN'), english], sitemap(paths)).problems
    ).toContain('/catalogo/arnes/: price 4850.00 is not the visible 4800.00');
  });
});

describe('ratings of a product page (FC 094 T1.3)', () => {
  const path = '/catalogo/arnes/';
  const ld = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: 'Arnés',
      aggregateRating: {
        '@type': 'AggregateRating',
        ratingValue: 4.5,
        reviewCount: 2,
      },
      review: [
        {
          '@type': 'Review',
          author: { '@type': 'Person', name: 'Ana F.' },
          reviewBody: 'Cómodo y firme en vía larga.',
        },
      ],
      ...extra,
    });
  const page = (body: string, jsonLd: string): OutPage => ({
    path,
    html: html({ path, other: '/en/catalog/arnes/', jsonLd: [jsonLd] }).replace(
      '</body>',
      `${body}</body>`
    ),
  });
  const ratingProblems = (result: ReturnType<typeof audit>) =>
    result.problems.filter((problem) => problem.includes('rating or review'));
  const SHOWN = '<p>4,5 · 2 reseñas</p><p>Cómodo y firme en vía larga.</p>';

  it('accepts the ones the page shows', () => {
    const result = audit([page(SHOWN, ld())]);
    expect(ratingProblems(result)).toEqual([]);
    expect(result.inputs.noRatingsPresent).toBe(true);
  });
  it('rejects a rating the page does not show, a missing count and an empty count', () => {
    expect(ratingProblems(audit([page('<p>Nada</p>', ld())]))).toHaveLength(1);
    expect(
      ratingProblems(
        audit([page('<p>4,5</p><p>Cómodo y firme en vía larga.</p>', ld())])
      )
    ).toHaveLength(1);
    const none = ld({
      aggregateRating: {
        '@type': 'AggregateRating',
        ratingValue: 0,
        reviewCount: 0,
      },
    });
    expect(ratingProblems(audit([page(SHOWN, none)]))).toHaveLength(1);
  });
  it('rejects a review without an author and a rating with no count at all', () => {
    const noAuthor = ld({
      review: [
        { '@type': 'Review', reviewBody: 'Cómodo y firme en vía larga.' },
      ],
    });
    expect(ratingProblems(audit([page(SHOWN, noAuthor)]))).toHaveLength(1);
    const noCount = ld({ aggregateRating: { '@type': 'AggregateRating' } });
    expect(ratingProblems(audit([page(SHOWN, noCount)]))).toHaveLength(1);
  });
  it('rejects unescaped markup in the block and ratings outside a product page', () => {
    expect(
      ratingProblems(audit([page(SHOWN, ld({ name: 'A & B' }))]))
    ).toHaveLength(1);
    const elsewhere = pair(1, { jsonLd: [ld()] });
    expect(ratingProblems(audit(elsewhere))).toHaveLength(1);
  });
  it('accepts a rating that states no review at all, when its average and count are shown', () => {
    const rating = ld({ review: undefined });
    expect(ratingProblems(audit([page(SHOWN, rating)]))).toEqual([]);
  });
  it('reads a block that is a list of nodes', () => {
    const list = `[${ld()}]`;
    expect(ratingProblems(audit([page(SHOWN, list)]))).toEqual([]);
  });
});
