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
    // No photo: the discipline pictogram stands in.
    expect(html).toContain('data-discipline="escalada"');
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
      'Accepts returns within 60 calendar days'
    );
    expect(show('en', false)).toContain('Final sale');
    expect(show('es-MX', true)).toContain('Acepta devolución');
    expect(show('es-MX', false)).toContain('Venta final');
    // FC 082 T2.6: final sale closes the voluntary return, never the warranty for a defect.
    expect(show('es-MX', false)).toContain(
      'no admite cambio ni devolución voluntaria (tu garantía por defecto de fábrica se conserva)'
    );
    expect(show('en', false)).toContain(
      'no voluntary return or exchange (statutory warranty for manufacturing defects applies)'
    );
  });

  it('shows the gallery in order, the first photo eager and the rest lazy', () => {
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
    expect(html.match(/loading="eager"/g)).toHaveLength(1);
    expect(html.match(/loading="lazy"/g)).toHaveLength(1);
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
});
