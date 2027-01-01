import { describe, expect, it } from 'vitest';
import { routeFor } from '../routes';
import { jsonLdProblems } from './jsonLdAudit';

const ORIGIN = 'https://yekora.mx';
const URL_ = `${ORIGIN}/catalogo/arnes/`;
const page = (body: string) => ({
  path: '/catalogo/arnes/',
  url: URL_,
  html: `<html><body>${body}</body></html>`,
});
const shown = (
  price = '$4,850.00 MXN',
  availability = 'InStock',
  policy = 'returnable'
) =>
  `<p data-price="true" class="p">${price}<!-- --> <span>IVA</span></p><p data-availability="${availability}"></p><p data-return-policy="${policy}"></p>`;

const RETURNABLE = {
  applicableCountry: 'MX',
  returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
  merchantReturnDays: 30,
};
const FINAL_SALE = {
  applicableCountry: 'MX',
  returnPolicyCategory: 'https://schema.org/MerchantReturnUnspecified',
  merchantReturnLink: `${ORIGIN}${routeFor('shipping', 'es-MX')}`,
};
const product = (offer: Record<string, unknown> = {}, extra = {}) => ({
  '@context': 'https://schema.org',
  '@type': 'Product',
  name: 'Arnés',
  sku: 'A-1',
  url: URL_,
  offers: {
    url: URL_,
    price: '4850.00',
    priceCurrency: 'MXN',
    availability: 'https://schema.org/InStock',
    hasMerchantReturnPolicy: RETURNABLE,
    ...offer,
  },
  ...extra,
});

describe('T1.1 J · JSON-LD of a page against what it shows (FC 091)', () => {
  it('accepts a product whose offer is the visible price, stock and policy', () => {
    expect(jsonLdProblems(page(shown()), [[product()]], true, ORIGIN)).toEqual(
      []
    );
    expect(
      jsonLdProblems(
        page(shown('$4,850.00', 'OutOfStock', 'final-sale')),
        [
          product({
            availability: 'https://schema.org/OutOfStock',
            hasMerchantReturnPolicy: FINAL_SALE,
          }),
        ],
        true,
        ORIGIN
      )
    ).toEqual([]);
  });

  it('names every fact that differs', () => {
    expect(
      jsonLdProblems(
        page(shown('$4,800.00 MXN', 'OutOfStock')),
        [
          product(
            { priceCurrency: 'USD', url: `${ORIGIN}/otro/` },
            { name: '', sku: 7 }
          ),
        ],
        true,
        ORIGIN
      )
    ).toEqual([
      '/catalogo/arnes/: Product without a name',
      '/catalogo/arnes/: Product without a SKU',
      '/catalogo/arnes/: Product URL is not the page',
      '/catalogo/arnes/: price 4850.00 is not the visible 4800.00',
      '/catalogo/arnes/: price is not in MXN',
      '/catalogo/arnes/: availability is not the visible one',
    ]);
  });

  it('refuses a page whose visible facts cannot be read', () => {
    expect(
      jsonLdProblems(page('<p>sin marcas</p>'), [product()], true, ORIGIN)
    ).toEqual([
      '/catalogo/arnes/: price 4850.00 is not the visible null',
      '/catalogo/arnes/: availability is not the visible one',
      '/catalogo/arnes/: return policy is not the visible one',
    ]);
  });

  it('asks a final sale for the policy in the language of its page, and for no days (FC 142 T2.4)', () => {
    const problems = (policy: unknown, path: string) =>
      jsonLdProblems(
        {
          path,
          url: `${ORIGIN}${path}`,
          html: page(shown(undefined, undefined, 'final-sale')).html,
        },
        [
          product(
            { hasMerchantReturnPolicy: policy, url: `${ORIGIN}${path}` },
            { url: `${ORIGIN}${path}` }
          ),
        ],
        true,
        ORIGIN
      );
    const english = {
      ...FINAL_SALE,
      merchantReturnLink: `${ORIGIN}${routeFor('shipping', 'en')}`,
    };
    const [es, en] = ['/catalogo/arnes/', '/en/catalog/arnes/'];
    expect(problems(FINAL_SALE, es)).toEqual([]);
    expect(problems(english, en)).toEqual([]);
    for (const [policy, path] of [
      [english, es],
      [FINAL_SALE, en],
      [{ ...FINAL_SALE, merchantReturnDays: 5 }, es],
      [{ ...FINAL_SALE, merchantReturnLink: undefined }, es],
    ] as const) {
      expect(problems(policy, path)).toEqual([
        `${path}: return policy is not the visible one`,
      ]);
    }
  });

  it('refuses a return policy that is not the one shown', () => {
    const wrong = (policy: unknown, visible = 'returnable') =>
      jsonLdProblems(
        page(shown(undefined, undefined, visible)),
        [product({ hasMerchantReturnPolicy: policy })],
        true,
        ORIGIN
      );
    const message = ['/catalogo/arnes/: return policy is not the visible one'];
    expect(wrong(undefined)).toEqual(message);
    expect(wrong({ ...RETURNABLE, applicableCountry: 'US' })).toEqual(message);
    expect(wrong({ ...RETURNABLE, merchantReturnDays: 60 })).toEqual(message);
    expect(wrong(RETURNABLE, 'final-sale')).toEqual(message);
    expect(wrong(RETURNABLE, 'other')).toEqual(message);
  });

  it('needs exactly one Product on a product page, none elsewhere, and an offer', () => {
    expect(jsonLdProblems(page(shown()), [], true, ORIGIN)).toEqual([
      '/catalogo/arnes/: a product page needs exactly one Product',
    ]);
    expect(jsonLdProblems(page(''), [product()], false, ORIGIN)).toEqual([
      '/catalogo/arnes/: Product outside a product page',
    ]);
    const bare = { ...product(), offers: undefined };
    expect(jsonLdProblems(page(shown()), [bare], true, ORIGIN)).toEqual([
      '/catalogo/arnes/: Product without an offer',
    ]);
  });

  it('needs schema.org context and a type on every node', () => {
    expect(
      jsonLdProblems(page(''), [{ '@type': 'Thing' }, 'text'], false, ORIGIN)
    ).toEqual([
      '/catalogo/arnes/: JSON-LD node without schema.org context or type',
    ]);
    expect(
      jsonLdProblems(
        page(''),
        [{ '@context': 'https://schema.org', '@type': 3 }],
        false,
        ORIGIN
      )
    ).toEqual([
      '/catalogo/arnes/: JSON-LD node without schema.org context or type',
    ]);
  });

  it('needs a numbered trail that stays on the site', () => {
    const trail = (itemListElement: unknown) => ({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement,
    });
    const ok = [
      { position: 1, name: 'Inicio', item: `${ORIGIN}/` },
      { position: 2, name: 'Arnés' },
    ];
    expect(jsonLdProblems(page(''), [trail(ok)], false, ORIGIN)).toEqual([]);
    const bad = [
      '/catalogo/arnes/: BreadcrumbList is not a numbered trail of this site',
    ];
    for (const steps of [
      undefined,
      [],
      [{ position: 2, name: 'Inicio' }],
      [{ position: 1, name: 3 }],
      [{ position: 1, name: 'Fuera', item: 'https://otro.mx/' }],
      [{ position: 1, name: 'Raro', item: 5 }],
      ['texto'],
    ]) {
      expect(jsonLdProblems(page(''), [trail(steps)], false, ORIGIN)).toEqual(
        bad
      );
    }
  });
});

describe('a family against what its page shows (FC 148 T2.4)', () => {
  const variant = (sku: string, price: string, stock: string, extra = {}) => {
    const url = `${URL_}?sku=${sku}`;
    return product(
      {
        url,
        price,
        availability: `https://schema.org/${stock}`,
        ...extra,
      },
      { sku, url }
    );
  };
  const group = (hasVariant: unknown, extra = {}) => ({
    '@context': 'https://schema.org',
    '@type': 'ProductGroup',
    productGroupID: 'arnes',
    name: 'Arnés',
    url: URL_,
    variesBy: ['https://schema.org/size'],
    hasVariant,
    ...extra,
  });
  const check = (node: object, html = shown()) =>
    jsonLdProblems(page(html), [node], true, ORIGIN);
  const TWO = [
    variant('A-1', '4000.00', 'OutOfStock'),
    variant('A-2', '4850.00', 'InStock'),
  ];

  it('accepts the lowest price that can be bought, or the lowest of all when none is left', () => {
    expect(check(group(TWO))).toEqual([]);
    expect(
      check(group([TWO[0]]), shown('$4,000.00 MXN', 'OutOfStock'))
    ).toEqual([]);
  });

  it('names every fact of the group that is missing or differs', () => {
    expect(
      check(
        group([TWO[1], TWO[1]], {
          name: '',
          productGroupID: '',
          variesBy: [],
          url: ORIGIN,
        }),
        shown('$1.00 MXN', 'OutOfStock')
      )
    ).toEqual(
      [
        'ProductGroup without a name',
        'ProductGroup without an id',
        'ProductGroup does not say what it varies by',
        'ProductGroup URL is not the page',
        'ProductGroup repeats a SKU',
        'lowest price 4850.00 is not the visible 1.00',
        'availability is not the visible one',
      ].map((problem) => `/catalogo/arnes/: ${problem}`)
    );
    const unread = check(
      group(TWO, { name: 1, productGroupID: 1, variesBy: 1 }),
      '<p data-return-policy="returnable"></p>'
    );
    expect(unread).toHaveLength(5);
  });

  it.each([
    ['no list', 'x'],
    ['an empty list', []],
    ['something that is not a node', [null]],
    ['another type', [{ ...TWO[1], '@type': 'Thing' }]],
    ['no name', [{ ...TWO[1], name: 1 }]],
    ['an empty name', [{ ...TWO[1], name: '' }]],
    ['no SKU', [{ ...TWO[1], sku: 1 }]],
    ['an empty SKU', [{ ...TWO[1], sku: '' }]],
    ['no offer', [{ ...TWO[1], offers: null }]],
    ['another address', [{ ...TWO[1], url: URL_ }]],
    [
      'an offer at another address',
      [variant('A-2', '4850.00', 'InStock', { url: URL_ })],
    ],
    ['a price out of shape', [variant('A-2', '4850', 'InStock')]],
    [
      'another currency',
      [variant('A-2', '4850.00', 'InStock', { priceCurrency: 'USD' })],
    ],
    [
      'another return policy',
      [
        variant('A-2', '4850.00', 'InStock', {
          hasMerchantReturnPolicy: FINAL_SALE,
        }),
      ],
    ],
  ])('refuses variants with %s', (_case, hasVariant) => {
    expect(check(group(hasVariant))).toEqual([
      '/catalogo/arnes/: ProductGroup without variants, or with an unsound one',
    ]);
  });
});
