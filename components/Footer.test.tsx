import { existsSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { getMessages } from '@/app/i18n';
import { SOCIAL_PROFILES } from '@/lib/social';
import { Footer } from './Footer';

describe('Footer', () => {
  const html = renderToStaticMarkup(
    <Footer locale="es-MX" messages={getMessages('es-MX')} />
  );

  it('shows the client logo and the brand promise', () => {
    expect(html).toContain(
      'src="/brand/elements/YEKORA_01_ISOTIPO_MARFIL.svg"'
    );
    expect(html).toContain('Equipo adecuado. Información clara.');
  });

  it('carries only the isotype and the name, and the descriptor file is gone (FC 078 T2.2)', () => {
    expect(html).toContain('YEKORA_02_NOMBRE_MARFIL.svg');
    expect(html).not.toContain('TIENDA_OUTDOOR');
    expect(
      existsSync('public/brand/elements/YEKORA_03_TIENDA_OUTDOOR_MARFIL.svg')
    ).toBe(false);
  });

  it('links the legal pages in the current language', () => {
    expect(html).toContain('href="/privacidad/"');
    expect(html).toContain('href="/cookies/"');
    expect(html).toContain('href="/terminos/"');
    expect(html).toContain('Aviso de privacidad');
  });

  it('links the shipping and returns policy in both languages', () => {
    expect(html).toMatch(
      /href="\/envios-y-devoluciones\/"[^>]*>Envíos y devoluciones<\/a>/
    );
    const english = renderToStaticMarkup(
      <Footer locale="en" messages={getMessages('en')} />
    );
    expect(english).toMatch(
      /href="\/en\/shipping-and-returns\/"[^>]*>Shipping and returns<\/a>/
    );
  });

  it('links each discipline to its products and credits Mexican makers without naming brands, with no language switch (FC 052 T2.2)', () => {
    expect(html).toContain('href="/catalogo/?disciplina=trail-running"');
    expect(html).toContain('href="/catalogo/?disciplina=campismo"');
    expect(html).toContain('href="/catalogo/?disciplina=preparacionismo"');
    expect(html).not.toContain('aria-label="ES, Español"');
    expect(html).not.toContain('aria-label="Idioma"');
    expect(html).toContain('Impulsamos a marcas y fabricantes mexicanos');
    expect(html).toContain(`© ${new Date().getFullYear()} YĒKORA.`);
  });

  it.each([
    ['es-MX', 'Síguenos', 'se abre en otra pestaña'],
    ['en', 'Follow us', 'opens in a new tab'],
  ] as const)(
    'links the social profiles in a new tab that cannot reach back, in %s (FC 112 T0.2, T0.3)',
    (locale, title, newTab) => {
      const page = renderToStaticMarkup(
        <Footer locale={locale} messages={getMessages(locale)} />
      );
      expect(page).toContain(`<nav aria-label="${title}">`);
      const external = page.match(/<a [^>]*target="_blank"[^>]*>[^<]*/g) ?? [];
      expect(external).toHaveLength(SOCIAL_PROFILES.length);
      for (const [index, { url }] of SOCIAL_PROFILES.entries()) {
        expect(external[index]).toContain(`href="${url}"`);
        expect(external[index]).toContain('rel="noopener noreferrer"');
        expect(external[index]).toContain('tap-target');
        expect(external[index]).toContain(newTab);
      }
      expect(page).not.toMatch(/<(script|iframe)/);
    }
  );
});
