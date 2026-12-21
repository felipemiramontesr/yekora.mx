import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProductVisual } from './ProductVisual';

describe('ProductVisual', () => {
  it('shows the photo with its alt text, lazily by default', () => {
    const html = renderToStaticMarkup(
      <ProductVisual
        image={{
          path: '/v1/media/dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
          alt: 'Alpine harness',
        }}
        discipline="escalada"
      />
    );
    expect(html).toContain(
      'src="https://apiv1.yekora.mx/v1/media/dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"'
    );
    expect(html).toContain('alt="Alpine harness"');
    expect(html).toContain('loading="lazy"');
    // FC 103 F2: decoded off the main thread, with no `sizes` when there is a single version.
    expect(html).toContain('decoding="async"');
    expect(html).not.toContain('sizes');
    expect(html).not.toContain('srcSet');
    expect(html).not.toContain('fetchPriority');
  });

  it('offers the 300 px thumbnail and the 800 px page photo when it has both (FC 117 F1)', () => {
    const html = renderToStaticMarkup(
      <ProductVisual
        image={{
          path: '/v1/media/dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
          thumbPath:
            '/v1/media/eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
          alt: '',
        }}
        discipline="escalada"
        loading="eager"
      />
    );
    expect(html).toContain(
      'srcSet="https://apiv1.yekora.mx/v1/media/eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee 300w, https://apiv1.yekora.mx/v1/media/dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd 800w"'
    );
    expect(html).toContain('sizes="(min-width: 768px) 50vw, 100vw"');
  });

  it('loads and fetches the first photo of a product page first (FC 091 T2.5)', () => {
    const html = renderToStaticMarkup(
      <ProductVisual
        image={{
          path: '/v1/media/dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
          alt: '',
        }}
        discipline="escalada"
        loading="eager"
      />
    );
    expect(html).toContain('loading="eager"');
    expect(html).toContain('fetchPriority="high"');
    expect(html).not.toContain('decoding');
    expect(html).toContain('width="800" height="800"');
  });

  it('falls back to the discipline pictogram, hidden from assistive tech', () => {
    const html = renderToStaticMarkup(
      <ProductVisual image={null} discipline="canonismo" />
    );
    expect(html).toContain('data-discipline="canonismo"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('<img');
  });

  it('draws a generic mountain for a discipline added later in the database', () => {
    const html = renderToStaticMarkup(
      <ProductVisual image={null} discipline="via-ferrata" />
    );
    expect(html).toContain('lucide-mountain');
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('data-discipline');
  });
});
