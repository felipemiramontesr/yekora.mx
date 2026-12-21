/**
 * FC 105 F0 evidence of the index of thumbnails (T1.2): built from the published snapshot, the
 * first photo of each product or none, asked of the site once, and empty rather than broken when
 * the answer fails or leaves its shape.
 */
import { describe, expect, it, vi } from 'vitest';
import type { CatalogSnapshot } from './snapshot';
import {
  buildThumbIndex,
  createThumbLoader,
  THUMBS_URL,
  thumbOf,
} from './thumbIndex';

const PHOTO = `/v1/media/${'a'.repeat(64)}`;
const SECOND = `/v1/media/${'b'.repeat(64)}`;

/** A product of the snapshot with only what the index reads. */
const product = (sku: string, images: string[], discipline = 'escalada') => ({
  sku,
  slug: sku.toLowerCase(),
  discipline,
  images: images.map((path) => ({ path, alt: '' })),
});

describe('buildThumbIndex', () => {
  it('keeps the first photo of each product and its discipline, or no path', () => {
    const snapshot = {
      exchangeRate: null,
      products: {
        'es-MX': [
          product('A-1', [PHOTO, SECOND]),
          product('B-2', [], 'campismo'),
        ],
        en: [],
      },
    } as unknown as CatalogSnapshot;
    expect(buildThumbIndex(snapshot)).toEqual({
      'A-1': { path: PHOTO, discipline: 'escalada', slug: 'a-1' },
      'B-2': { path: null, discipline: 'campismo', slug: 'b-2' },
    });
  });

  it('points at the 300 px version of the first photo when it has one (FC 117)', () => {
    const snapshot = {
      exchangeRate: null,
      products: {
        'es-MX': [
          {
            ...product('A-1', []),
            images: [{ path: PHOTO, thumbPath: SECOND, alt: '' }],
          },
        ],
        en: [],
      },
    } as unknown as CatalogSnapshot;
    expect(buildThumbIndex(snapshot)['A-1'].path).toBe(SECOND);
  });
});

describe('thumbOf (FC 105 F3)', () => {
  const index = {
    'A-1': { path: PHOTO, discipline: 'escalada', slug: 'cuerda' },
    'B-2': { path: null, discipline: 'campismo' },
  };

  it('finds a product by its SKU first, otherwise by its slug', () => {
    expect(thumbOf(index, { sku: 'A-1', slug: 'otra' })?.path).toBe(PHOTO);
    expect(thumbOf(index, { slug: 'cuerda' })?.path).toBe(PHOTO);
    expect(thumbOf(index, { slug: 'cuerda' })?.path).toBe(PHOTO);
  });

  it('finds nothing without either, or for an entry of an older index with no slug', () => {
    expect(thumbOf(index, {})).toBeUndefined();
    expect(thumbOf(index, { slug: 'b-2' })).toBeUndefined();
    expect(thumbOf(index, { sku: 'Z-9' })).toBeUndefined();
  });
});

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

describe('createThumbLoader', () => {
  it('asks the site once and shares the index', async () => {
    const index = { 'A-1': { path: PHOTO, discipline: 'escalada' } };
    const fetchImpl = vi.fn<typeof fetch>(async () => answer(200, index));
    const load = createThumbLoader(fetchImpl);
    expect(await load()).toEqual(index);
    expect(await load()).toEqual(index);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(THUMBS_URL);
  });

  it.each([
    ['a failed answer', async () => answer(404, {})],
    [
      'a path that is not a blob of the API',
      async () =>
        answer(200, {
          'A-1': { path: 'https://x.test/a.jpg', discipline: 'x' },
        }),
    ],
    [
      'no connection',
      async () => {
        throw new TypeError('offline');
      },
    ],
  ])('leaves an empty index on %s', async (_case, reply) => {
    const load = createThumbLoader(vi.fn<typeof fetch>(reply));
    expect(await load()).toEqual({});
  });
});
