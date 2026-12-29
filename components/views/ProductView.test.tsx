import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import fixture from '@/e2e/fixtures/catalog.json';
import { parseSnapshot } from '@/lib/catalog/snapshot';
import { ProductView } from './ProductView';

const snapshot = parseSnapshot(fixture);
const [harness, , shoes] = snapshot.products.en;

describe('ProductView', () => {
  it('shows name, references, both prices, the FIX note and the way back (English)', () => {
    const html = renderToStaticMarkup(
      <ProductView
        locale="en"
        product={harness}
        exchangeRate={snapshot.exchangeRate}
      />
    );
    expect(html).toContain('<h1');
    expect(html).toContain('Alpine harness (E2E test)');
    expect(html).toContain('Climbing');
    expect(html).not.toContain('Advanced');
    // Its properties, as the store set them (FC 048): «group: value».
    expect(html).toContain('Material:');
    expect(html).toContain('Nylon');
    expect(html).toContain('Color:');
    expect(html).toContain('$4,850.00 MXN');
    expect(html).toContain('≈ $262.16 USD');
    expect(html).toContain('18.5000 MXN per USD');
    expect(html).toContain('In stock');
    expect(html).toContain('E2E-0001');
    expect(html).toContain('href="/en/catalog/"');
    // FC 091 F2: the discipline step of the trail is its page.
    expect(html).toContain('href="/en/discipline/escalada/"');
    // FC 105 F3: the fixture gives the harness a photo, fetched first as the largest paint; the
    // page photo of FC 117 or its thumbnail, as the box asks, never its zoom, which only the
    // viewer asks for.
    const [first] = harness.images;
    expect(html).toContain(
      `<link rel="preload" as="image" imageSrcSet="https://apiv1.yekora.mx${first.thumbPath} 300w, https://apiv1.yekora.mx${first.path} 800w"`
    );
    expect(html).not.toContain(first.zoomPath);
    expect(html).toContain('alt="Alpine harness, front view"');
    // No photo: the discipline pictogram stands in.
    expect(
      renderToStaticMarkup(
        <ProductView
          locale="en"
          product={shoes}
          exchangeRate={snapshot.exchangeRate}
        />
      )
    ).toContain('data-discipline="trail-running"');
  });

  it('says whether the product accepts returns, in both languages (FC 073)', () => {
    const show = (locale: 'en' | 'es-MX', allowsReturn: boolean) =>
      renderToStaticMarkup(
        <ProductView
          locale={locale}
          product={{ ...harness, allowsReturn }}
          exchangeRate={snapshot.exchangeRate}
        />
      );
    expect(show('en', true)).toContain(
      'Accepts returns within 30 calendar days'
    );
    expect(show('en', false)).toContain('Final sale');
    expect(show('es-MX', true)).toContain('Acepta devolución');
    expect(show('es-MX', false)).toContain('Venta final');
    // FC 142 T2.3: the rule of each channel, and a defect or a wrong product always comes back.
    expect(show('es-MX', false)).toContain(
      'si compras en línea, tienes 5 días hábiles desde la entrega. Si llega con defecto o no es lo que pediste, puedes devolverlo'
    );
    expect(show('en', false)).toContain(
      'if you buy online, you have 5 business days from delivery. If it arrives defective or is not what you ordered, you can return it'
    );
  });

  it('shows the first photo eager and the strip of the rest lazy, in order (FC 117)', () => {
    const html = renderToStaticMarkup(
      <ProductView
        locale="en"
        product={{
          ...shoes,
          images: [
            {
              path: '/v1/media/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
              alt: 'Side',
            },
            {
              path: '/v1/media/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
              thumbPath:
                '/v1/media/cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
              alt: 'Sole',
            },
          ],
        }}
        exchangeRate={null}
      />
    );
    expect(
      html.indexOf(
        'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
      )
    ).toBeLessThan(
      html.indexOf(
        'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
      )
    );
    // The page photo once, eager; the strip of thumbnails lazy, the second by its 300 px version.
    expect(html.match(/loading="eager"/g)).toHaveLength(1);
    expect(html.match(/loading="lazy"/g)).toHaveLength(2);
    expect(html).toContain(
      'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'
    );
    expect(html).toContain('1 / 2');
    expect(html).toContain('Out of stock');
    expect(html).toContain('Prices in Mexican pesos (MXN).');
  });

  it('shows pesos only in Spanish', () => {
    const html = renderToStaticMarkup(
      <ProductView
        locale="es-MX"
        product={snapshot.products['es-MX'][0]}
        exchangeRate={snapshot.exchangeRate}
      />
    );
    expect(html).toContain('Volver al catálogo');
    expect(html).toContain('href="/catalogo/"');
    expect(html).not.toContain('USD');
  });

  it('states the rating and the reviews in the JSON-LD only with the same ones on the page (FC 094 T1.3 V)', () => {
    const reviewSummary = {
      averageRating: 4.5,
      reviewCount: 4,
      recentReviews: [
        {
          id: 3,
          rating: 5,
          title: 'Light and sturdy',
          body: 'Held up on a three-day trek.',
          displayName: 'Ana F.',
          verified: true as const,
          createdAt: '2026-12-01T10:00:00.000Z',
        },
      ],
    };
    const show = (product: typeof harness) =>
      renderToStaticMarkup(
        <ProductView
          locale="en"
          product={product}
          exchangeRate={snapshot.exchangeRate}
        />
      );
    const rated = show({ ...harness, reviewSummary });
    const ld = rated.slice(rated.indexOf('"aggregateRating"'));
    expect(ld).toContain('"ratingValue":4.5');
    expect(ld).toContain('"reviewCount":4');
    expect(rated).toContain('4.5 out of 5');
    expect(rated).toContain('4 reviews');
    expect(rated.match(/Held up on a three-day trek\./g)).toHaveLength(2);
    const plain = show({ ...harness, reviewSummary: undefined });
    expect(plain).not.toContain('aggregateRating');
    expect(plain).toContain('This product has no reviews yet');
  });
});
