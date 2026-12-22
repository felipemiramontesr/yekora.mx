import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LegalView } from './LegalView';

describe('LegalView', () => {
  it('privacy notice: LFPDPPP 2025 sections, the real controller, no abrogated authority', () => {
    const html = renderToStaticMarkup(
      <LegalView locale="es-MX" document="privacy" />
    );
    expect(html).toContain('Aviso de privacidad y manejo de datos personales');
    expect(html).toContain('20 de marzo de 2025');
    expect(html).toContain('Derechos ARCO');
    expect(html).toContain('es Ana Karen Flores Baca, con domicilio en');
    expect(html).toContain('C.P. 98612, Guadalupe, Zacatecas');
    expect(html).toContain('enviando una solicitud a contacto@yekora.mx');
    expect(html).toContain(
      'cookies técnicas propias (de preferencias del navegador'
    );
    expect(html).not.toContain('INAI');
    expect(html).not.toContain('<table');
  });

  it.each([
    [
      'es-MX',
      [
        'Finalidades secundarias: envío de comunicaciones comerciales',
        'enteramente voluntario',
        'permanece desactivado por defecto',
        'No usamos tus datos para perfiles comerciales ni analítica',
        'un plazo mínimo de 10 años contados desde la fecha de tu pedido',
        'artículos 38, 46 y 49 del Código de Comercio',
        'Mi cuenta › Privacidad',
        'veinte días contados desde que recibamos tu solicitud',
        'Secretaría Anticorrupción y Buen Gobierno',
        'se bloquean',
        '22 de diciembre de 2026',
      ],
      [
        'Finalidades secundarias: ninguna',
        '5 años',
        'después los eliminamos',
        '20 días hábiles',
        'cierre del ejercicio fiscal',
      ],
    ],
    [
      'en',
      [
        'Secondary purposes: sending commercial communications',
        'entirely optional',
        'remains disabled by default',
        'We do not use your data for commercial profiling or analytics',
        'a minimum of 10 years from the date of your order',
        'Articles 38, 46 and 49 of Mexico’s Commercial Code',
        'My account › Privacy',
        'a maximum of twenty days from receiving your request',
        'Secretaría Anticorrupción y Buen Gobierno',
        'they are blocked',
        'December 22, 2026',
      ],
      [
        'Secondary purposes: none',
        '5 years',
        'after that we delete it',
        '20 business days',
        'close of the corresponding fiscal year',
      ],
    ],
  ] as const)(
    'privacy notice states the optional purpose, the self-service rights and ten years (FC 081 T2.1, T2.2): %s',
    (locale, said, gone) => {
      const html = renderToStaticMarkup(
        <LegalView locale={locale} document="privacy" />
      );
      for (const phrase of said) expect(html).toContain(phrase);
      for (const phrase of gone) expect(html).not.toContain(phrase);
    }
  );

  it('cookie policy lists every technical cookie the site sets, the two of preferences and the two of the session (FC 092 T2.4, FC 122 T2.6)', () => {
    const html = renderToStaticMarkup(
      <LegalView locale="es-MX" document="cookies" />
    );
    expect(html).toContain('<table');
    expect(html).toContain('yekora_cookie_consent');
    expect(html).not.toContain('yekora_location_consent');
    expect(html).toContain('yekora_locale');
    expect(html).toContain('__Host-yekora_session');
    expect(html).toContain('__Host-yekora_device');
    expect(html.match(/<tr /g)).toHaveLength(5);
    expect(html).toContain('dos de preferencias');
  });

  it('cookie, privacy and terms no longer speak of the location, the geocoders or the postal code of the header (FC 122 T2.6)', () => {
    for (const document of ['cookies', 'privacy', 'terms'] as const) {
      for (const locale of ['es-MX', 'en'] as const) {
        const html = renderToStaticMarkup(
          <LegalView locale={locale} document={document} />
        );
        for (const gone of [
          'BigDataCloud',
          'Nominatim',
          'api-bdc.io',
          'yekora_location_consent',
          'yekora_delivery_place_v1',
        ]) {
          expect(html, `${document} ${locale}`).not.toContain(gone);
        }
        expect(html.toLowerCase()).not.toMatch(/ubicaci|geoloc|location/);
      }
    }
  });

  it('privacy notice and terms say one card is kept, that Stripe holds it, and that Link and the wallets are independent, in both languages (FC 057 T2.4)', () => {
    const expected = {
      'es-MX': [
        'como máximo una tarjeta',
        'Stripe Link',
        'Apple Pay',
        'Google Pay',
        'no modifica ni elimina',
        'Edit wallet',
      ],
      en: [
        'at most one card',
        'Stripe Link',
        'Apple Pay',
        'Google Pay',
        'does not modify or delete',
        'Edit wallet',
      ],
    } as const;
    for (const locale of ['es-MX', 'en'] as const) {
      for (const document of ['privacy', 'terms'] as const) {
        const html = renderToStaticMarkup(
          <LegalView locale={locale} document={document} />
        );
        for (const phrase of expected[locale]) {
          expect(html, `${locale} ${document}`).toContain(phrase);
        }
      }
    }
  });

  it('terms ground the site in Mexican consumer law, in English too', () => {
    const spanish = renderToStaticMarkup(
      <LegalView locale="es-MX" document="terms" />
    );
    expect(spanish).toContain('moneda nacional (MXN)');
    expect(spanish).toContain('NMX-COE-001-SCFI-2018');
    expect(spanish).toContain('operado por Ana Karen Flores Baca');
    expect(spanish).toContain(
      'tribunales competentes de Guadalupe, Zacatecas, México'
    );
    const english = renderToStaticMarkup(
      <LegalView locale="en" document="terms" />
    );
    expect(english).toContain('Site use policy');
  });
});
