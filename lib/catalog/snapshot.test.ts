import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import fixture from '@/e2e/fixtures/catalog.json';
import {
  EMPTY_SNAPSHOT,
  findFamily,
  findProduct,
  loadSnapshot,
  parseSnapshot,
  PLACEHOLDER_SLUG,
  productParams,
  SNAPSHOT_FILE,
  snapshotFrom,
} from './snapshot';

const dir = mkdtempSync(join(tmpdir(), 'yekora-snapshot-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const snapshot = parseSnapshot(fixture);
/** Its products without a family, in both languages. */
const loose = {
  'es-MX': snapshot.products['es-MX'].filter((one) => !one.familySlug),
  en: snapshot.products.en.filter((one) => !one.familySlug),
};

describe('parseSnapshot', () => {
  it('accepts the E2E fixture (the canonical row included)', () => {
    expect(snapshot.products.en[0]).toMatchObject({
      priceMxnCents: 485000,
      priceUsdCents: 26216,
    });
  });

  it('refuses languages that disagree on the products (hreflang would 404)', () => {
    expect(() =>
      parseSnapshot({
        ...fixture,
        products: { ...fixture.products, en: fixture.products.en.slice(1) },
      })
    ).toThrow('es-MX and en must list the same products');
  });

  it('refuses a variant without its family, which would have no page (FC 148)', () => {
    const message = 'a variant names a family the snapshot does not have';
    expect(() => parseSnapshot({ ...fixture, families: undefined })).toThrow(
      message
    );
    expect(() =>
      parseSnapshot({ ...fixture, families: { ...fixture.families, en: [] } })
    ).toThrow(message);
  });
});

describe('the values of a family (FC 148)', () => {
  /** The fixture with other values in the first axis of its family, in English. */
  const withValues = (values: unknown) => {
    const [boot] = fixture.families.en;
    const [color, size] = boot.axes;
    return {
      ...fixture,
      families: {
        ...fixture.families,
        en: [{ ...boot, axes: [{ ...color, values }, size] }],
      },
    };
  };

  it.each([
    ['no values', undefined],
    ['an empty list', []],
  ])('are at least one per axis: refuses %s', (_case, values) => {
    expect(() => parseSnapshot(withValues(values))).toThrow('values');
  });

  it('hold every one its variants have', () => {
    const [black] = fixture.families.en[0].axes[0].values;
    expect(() => parseSnapshot(withValues([black]))).toThrow(
      'a variant has a value its family does not list'
    );
  });
});

describe('snapshotFrom', () => {
  it('joins both languages and keeps the FIX of the read', () => {
    expect(
      snapshotFrom(
        {
          exchangeRate: snapshot.exchangeRate,
          products: loose['es-MX'],
        },
        { exchangeRate: snapshot.exchangeRate, products: loose.en }
      )
    ).toEqual({ exchangeRate: snapshot.exchangeRate, products: loose });
  });
});

describe('loadSnapshot', () => {
  it('is the empty catalog when no snapshot was written (next dev, production until K-07)', () => {
    expect(loadSnapshot(join(dir, 'missing.json'))).toBe(EMPTY_SNAPSHOT);
  });

  it('reads and validates a written snapshot', () => {
    const file = join(dir, 'ok.json');
    writeFileSync(file, JSON.stringify(fixture));
    expect(loadSnapshot(file)).toEqual(snapshot);
  });

  it('never turns a corrupt snapshot into an empty catalog', () => {
    const file = join(dir, 'bad.json');
    writeFileSync(file, JSON.stringify({ products: {} }));
    expect(() => loadSnapshot(file)).toThrow();
  });

  it('reads .catalog/snapshot.json under the working directory by default', () => {
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(dir);
    expect(SNAPSHOT_FILE).toBe(join('.catalog', 'snapshot.json'));
    expect(loadSnapshot()).toBe(EMPTY_SNAPSHOT);
    cwd.mockRestore();
  });
});

describe('productParams', () => {
  it('lists one param per loose product and one per family', () => {
    expect(productParams(snapshot, 'es-MX')).toEqual([
      { slug: 'e2e-arnes-alpino' },
      { slug: 'e2e-mochila-ligera-28l' },
      { slug: 'e2e-tenis-trail' },
      { slug: 'e2e-bota-alpina' },
    ]);
  });

  it('gives an empty catalog only the placeholder, which no real slug can match', () => {
    expect(productParams(EMPTY_SNAPSHOT, 'en')).toEqual([
      { slug: PLACEHOLDER_SLUG },
    ]);
    expect(PLACEHOLDER_SLUG).not.toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });
});

describe('findProduct', () => {
  it('finds a product in the language of the page', () => {
    expect(findProduct(snapshot, 'en', 'e2e-tenis-trail')?.name).toBe(
      'Trail shoes (E2E test)'
    );
  });

  it('is undefined for the placeholder or an unknown slug', () => {
    expect(findProduct(snapshot, 'en', PLACEHOLDER_SLUG)).toBeUndefined();
    expect(findProduct(EMPTY_SNAPSHOT, 'es-MX', 'x')).toBeUndefined();
  });

  it('never finds a variant, which lives in the page of its family (FC 148)', () => {
    expect(
      findProduct(snapshot, 'en', 'e2e-bota-alpina-negro-26')
    ).toBeUndefined();
  });
});

describe('findFamily (FC 148)', () => {
  it('gives the family and its variants in the language of the page', () => {
    const page = findFamily(snapshot, 'en', 'e2e-bota-alpina');
    expect(page?.family.name).toBe('Alpine boot (E2E test)');
    expect(page?.variants.map(({ sku }) => sku)).toEqual([
      'E2E-0004',
      'E2E-0005',
      'E2E-0006',
    ]);
  });

  it('is undefined for a loose product and in a catalog without families', () => {
    expect(findFamily(snapshot, 'en', 'e2e-tenis-trail')).toBeUndefined();
    expect(findFamily(EMPTY_SNAPSHOT, 'en', 'e2e-bota-alpina')).toBeUndefined();
  });
});
