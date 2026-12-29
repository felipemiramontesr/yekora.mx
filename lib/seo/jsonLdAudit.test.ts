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
