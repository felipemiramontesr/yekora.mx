import { describe, expect, it } from 'vitest';
import {
  isDescriptionInRange,
  productMetaDescription,
} from './metaDescription';

const words = (count: number) =>
  Array.from({ length: count }, (_, i) => `palabra${i}`).join(' ');

const length = (text: string) => [...text].length;

const describeProduct = (description: string, name = 'Mochila') =>
  productMetaDescription(
    { name, description, disciplineName: 'Senderismo' },
    'es-MX'
  );

describe('meta descriptions (FC 091 T1.1 M)', () => {
  it('accepts 70 to 160 characters and nothing else, counting «Ē» once', () => {
    expect(isDescriptionInRange('a'.repeat(69))).toBe(false);
    expect(isDescriptionInRange('a'.repeat(70))).toBe(true);
    expect(isDescriptionInRange(`${'a'.repeat(159)}Ē`)).toBe(true);
    expect(isDescriptionInRange('a'.repeat(161))).toBe(false);
  });

  it('keeps a product description already in range, with its spaces collapsed', () => {
    const own =
      'Cuerda  trenzada de nylon\npara amarres, refugios y emergencias en la montaña o en casa.';
    expect(describeProduct(own)).toBe(
      'Cuerda trenzada de nylon para amarres, refugios y emergencias en la montaña o en casa.'
    );
  });

  it('cuts a long one at the last whole word and closes it with «…»', () => {
    const cut = describeProduct(`${words(40)}.`);
    expect(length(cut)).toBeLessThanOrEqual(160);
    expect(cut.endsWith('…')).toBe(true);
    expect(cut).not.toMatch(/ …$/u);
  });

  it('drops the punctuation left before the cut', () => {
    expect(describeProduct(`${'a'.repeat(150)}, ${'b'.repeat(20)}`)).toBe(
      `${'a'.repeat(150)}…`
    );
  });

  it('cuts a text without spaces at the limit', () => {
    expect(describeProduct('x'.repeat(200))).toBe(`${'x'.repeat(159)}…`);
  });

  it('completes a short one with the approved sentence (GrayMan, 2026-12-05)', () => {
    const es = productMetaDescription(
      {
        name: 'Paracord',
        description: 'Cuerda de alta resitencia.',
        disciplineName: 'Preparacionismo',
      },
      'es-MX'
    );
    expect(es).toBe(
      'Cuerda de alta resitencia. Paracord para Preparacionismo en YĒKORA, con envío a todo México.'
    );
    expect(isDescriptionInRange(es)).toBe(true);
    expect(
      productMetaDescription(
        {
          name: 'Paracord',
          description: 'Strong cord',
          disciplineName: 'Prepping',
        },
        'en'
      )
    ).toBe(
      'Strong cord. Paracord for Prepping at YĒKORA, shipped across Mexico.'
    );
  });

  it('uses the sentence alone when the product has no description, and cuts a long name', () => {
    expect(
      productMetaDescription(
        { name: 'Paracord', description: '  ', disciplineName: 'Escalada' },
        'es-MX'
      )
    ).toBe('Paracord para Escalada en YĒKORA, con envío a todo México.');
    const long = describeProduct('Breve.', words(30));
    expect(length(long)).toBeLessThanOrEqual(160);
    expect(long.endsWith('…')).toBe(true);
  });
});
