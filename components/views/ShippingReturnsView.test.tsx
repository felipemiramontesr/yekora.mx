import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ShippingReturnsView } from './ShippingReturnsView';

describe('ShippingReturnsView', () => {
  const show = (locale: 'es-MX' | 'en') =>
    renderToStaticMarkup(<ShippingReturnsView locale={locale} />);

  it('states the Spanish policy Ω approved (K-08, FC 082)', () => {
    const html = show('es-MX');
    expect(html).toMatch(/<h1[^>]*>Envíos y devoluciones<\/h1>/);
    expect(html).toContain('a toda la República Mexicana');
    expect(html).toContain(
      'máximo de 5 días hábiles después de recibir el producto; tu banco puede tardar hasta 15 días naturales'
    );
    expect(html).toContain('contacto@yekora.mx');
    expect(html).toContain('492 942 1780');
  });

  it.each([
    [
      'es-MX',
      [
        // T2.1 and T2.2: thirty days, the five of a purchase online and what is final sale.
        'Tienes 30 días naturales a partir de la entrega para devolver un producto',
        'dentro de los 5 días hábiles siguientes a la entrega física',
        'corriendo a tu cargo los gastos de flete de retorno',
        // FC 142 T2.3: online the five days cover a final sale too, and the safety gear is one.
        'también si el artículo es de venta final',
        'No cuentan los sábados, los domingos ni los días de descanso obligatorio',
        'arneses, anclajes, cascos, cintas, aseguradores, mosquetones, cuerdas y poleas',
        'artículos de cuidado personal',
        'primera capa térmica de contacto directo',
        'productos de limpieza y mantenimiento técnico',
        'artículos personalizados o hechos a medida',
        'siempre que se informe antes de comprar',
        'no anula tu garantía',
        // T2.3: ninety days, the transport and the way after day thirty.
        'garantía legal no menor a 90 días naturales',
        'cubre los costos de transporte necesarios',
        'a partir del día 31',
        'para artículos de venta final con defecto de fábrica',
      ],
      [
        '60 días naturales',
        'salvo en los artículos de venta final',
        'garantía oficial de su fabricante',
      ],
    ],
    [
      'en',
      [
        'You have 30 calendar days from delivery to return a product',
        'within 5 business days following physical delivery',
        'return shipping costs borne by you',
        'including for final sale items',
        'Saturdays, Sundays and mandatory public holidays do not count',
        'harnesses, anchors, helmets, slings, belay devices, carabiners, ropes and pulleys',
        'personal care products',
        'direct-contact thermal base layers',
        'technical cleaning and maintenance supplies',
        'customized items',
        'disclosed prior to purchase',
        'does not waive your warranty',
        'warranty of no less than 90 calendar days',
        'covers necessary transportation costs',
        'from day 31',
        'final sale items with manufacturing defects',
      ],
      [
        '60 calendar days',
        'except for final sale items',
        'official warranty. ',
      ],
    ],
  ] as const)(
    'states the windows, the final sale and the warranty (FC 082 T2.1–T2.3): %s',
    (locale, said, gone) => {
      const html = show(locale);
      for (const phrase of said) expect(html).toContain(phrase);
      for (const phrase of gone) expect(html).not.toContain(phrase);
    }
  );

  // T1.1: the store pays when the product failed or under warranty; the buyer when they changed
  // their mind or used the five days.
  it('assigns the return shipping cost as truth table T1.1 says', () => {
    const html = show('es-MX');
    expect(html).toContain(
      'o se tramita bajo garantía, YĒKORA cubre íntegramente el transporte'
    );
    expect(html).toContain(
      'por revocación legal de 5 días o por cambio voluntario de opinión, preferencia o talla, el envío de devolución corre por tu cuenta'
    );
  });

  it('is translated to English with the same rules', () => {
    const html = show('en');
    expect(html).toMatch(/<h1[^>]*>Shipping and returns<\/h1>/);
    expect(html).toContain(
      'within 5 business days of receiving the product; your bank may take up to 15 calendar days'
    );
    expect(html).toContain('YĒKORA fully covers transportation');
  });
});
