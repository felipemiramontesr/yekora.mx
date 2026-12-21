import { describe, expect, it } from 'vitest';
import type { Product } from '@/lib/api/catalogClient';
import { disciplinesOf, gridItem } from './gridItem';

const MAIN = { discipline: 'montana', disciplineName: 'Montaña' };

describe('disciplinesOf (FC 114 T2.2)', () => {
  it('is the main discipline alone in a snapshot from before the list', () => {
    expect(disciplinesOf(MAIN)).toEqual([{ slug: 'montana', name: 'Montaña' }]);
  });

  it('gives the main one first and none twice, named by its slug when the name is missing', () => {
    expect(
      disciplinesOf({
        ...MAIN,
        disciplines: ['escalada', 'montana', 'surf'],
        disciplineNames: ['Escalada', 'Montaña'],
      })
    ).toEqual([
      { slug: 'montana', name: 'Montaña' },
      { slug: 'escalada', name: 'Escalada' },
      { slug: 'surf', name: 'surf' },
    ]);
    expect(disciplinesOf({ ...MAIN, disciplines: ['surf'] })[1].name).toBe(
      'surf'
    );
  });
});

describe('the photo of a card (FC 117)', () => {
  const PHOTO = `/v1/media/${'a'.repeat(64)}`;
  const THUMB = `/v1/media/${'b'.repeat(64)}`;
  const card = (images: Product['images']) =>
    gridItem(
      {
        ...MAIN,
        slug: 'cuerda',
        name: 'Cuerda',
        priceMxnCents: 100,
        inStock: true,
        images,
      } as unknown as Product,
      'es-MX'
    ).image;

  it('is the 300 px version of the first photo, else the photo itself, else none', () => {
    expect(card([{ path: PHOTO, thumbPath: THUMB, alt: 'Cuerda' }])).toEqual({
      path: THUMB,
      alt: 'Cuerda',
    });
    expect(card([{ path: PHOTO, alt: 'Cuerda' }])).toEqual({
      path: PHOTO,
      alt: 'Cuerda',
    });
    expect(card([])).toBeNull();
  });
});
