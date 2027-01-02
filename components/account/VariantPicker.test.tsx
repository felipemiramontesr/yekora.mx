// @vitest-environment jsdom
/**
 * FC 148 F4 evidence of the choice the till and the transfers share (T2.6): one line per family, what
 * was scanned by itself, the chips of each axis in the order of the store, and one SKU at the end.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { getMessages, type Locale } from '@/app/i18n';
import { fill } from '@/lib/catalog/format';
import { axesOf, FoundProducts, groupFamilies } from './VariantPicker';

afterEach(cleanup);

const COLORS = { Negro: 41, Rojo: 42 } as const;
const SIZES = { S: 13, M: 11, L: 12 } as const;

/** A boot of a color and a size; the sizes are numbered in an order that is not the one of the store. */
const boot = (
  color: keyof typeof COLORS,
  size: keyof typeof SIZES,
  left = 3
) => ({
  sku: `BOTA-${color}-${size}`.toUpperCase(),
  nameEs: `Bota — ${color}, ${size}`,
  nameEn: `Boot — ${color}, ${size}`,
  left,
  barcode: `75${COLORS[color]}${SIZES[size]}a`,
  family: { id: 9, nameEs: 'Bota', nameEn: 'Boot' },
  values: [
    {
      axisId: 4,
      axisEs: 'Color',
      axisEn: 'Colour',
      valueId: COLORS[color],
      valueEs: color,
      valueEn: `${color} (en)`,
      position: 0,
    },
    {
      axisId: 1,
      axisEs: 'Talla',
      axisEn: 'Size',
      valueId: SIZES[size],
      valueEs: size,
      valueEn: size,
      position: Object.keys(SIZES).indexOf(size),
    },
  ],
});
const ROPE = { sku: 'ROPE', nameEs: 'Cuerda', nameEn: 'Rope', left: 1 };
type Found = Parameters<typeof groupFamilies<typeof ROPE>>[0][number] &
  Partial<ReturnType<typeof boot>>;
const BOOTS = [
  boot('Negro', 'L'),
  boot('Negro', 'S'),
  boot('Rojo', 'M', 0),
  boot('Rojo', 'S'),
];

function show(
  products: readonly Found[],
  {
    asked = 'bota',
    locale = 'es-MX',
    told = true,
  }: { asked?: string; locale?: Locale; told?: boolean } = {}
) {
  render(
    <FoundProducts
      products={products}
      asked={asked}
      texts={getMessages(locale).account.pos.variants}
      locale={locale}
      unitsOf={({ left }) => (told ? left : undefined)}
    >
      {({ sku }) => <b data-testid="line">{sku}</b>}
    </FoundProducts>
  );
  return getMessages(locale).account.pos.variants;
}
const lines = () =>
  screen.queryAllByTestId('line').map(({ textContent }) => textContent);
const pick = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('radio', { name }));

describe('the lines of a list', () => {
  it('gathers each family where its first product was, and leaves the loose ones alone', () => {
    const entries = groupFamilies<Found>(
      [BOOTS[0], ROPE, BOOTS[1], BOOTS[2]],
      ''
    );
    expect(
      entries.map((entry) =>
        'product' in entry
          ? entry.product.sku
          : [entry.family.nameEs, entry.products.length]
      )
    ).toEqual([['Bota', 3], 'ROPE']);
  });

  it.each([
    ['its SKU', ' bota-negro-s '],
    ['its bar code', '754113A'],
  ])('puts first, by itself, what was asked by %s', (_by, asked) => {
    show(BOOTS, { asked });
    expect(lines()).toEqual(['BOTA-NEGRO-S']);
  });

  it('has nothing to choose when only one product of a family was found', () => {
    show([BOOTS[0], ROPE]);
    expect(lines()).toEqual(['BOTA-NEGRO-L', 'ROPE']);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('the choice of a combination', () => {
  it('orders the values as the store set them, and the ones of the same place by their number', () => {
    expect(axesOf(BOOTS, 'es-MX')).toEqual([
      {
        groupCode: '4',
        groupName: 'Color',
        values: [
          { valueCode: '41', valueName: 'Negro' },
          { valueCode: '42', valueName: 'Rojo' },
        ],
      },
      {
        groupCode: '1',
        groupName: 'Talla',
        values: [
          { valueCode: '13', valueName: 'S' },
          { valueCode: '11', valueName: 'M' },
          { valueCode: '12', valueName: 'L' },
        ],
      },
    ]);
    expect(axesOf([{}, BOOTS[0]], 'es-MX')).toEqual([]);
  });

  it('is open when nothing else was found, and ends in one SKU', () => {
    const t = show(BOOTS);
    expect(
      screen.getByText(fill(t.waiting, { options: 'color y talla' }))
    ).toBeTruthy();
    pick('Negro');
    expect(lines()).toEqual([]);
    // There is no black M, and the red one is sold out.
    expect(screen.getByRole('radio', { name: `M ${t.notMade}` })).toBeTruthy();
    pick('L');
    expect(lines()).toEqual(['BOTA-NEGRO-L']);
    pick(/^Rojo/);
    // No red L: the color just picked wins and the size starts again.
    expect(lines()).toEqual([]);
    pick(`M ${t.soldOut}`);
    expect(lines()).toEqual(['BOTA-ROJO-M']);
  });

  it('opens and closes beside other products, and does not tell what it must not', () => {
    const t = show([...BOOTS, ROPE], { told: false });
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: `${t.choose}: Bota` }));
    pick(/^Rojo/);
    expect(screen.queryByText(t.soldOut)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: `${t.hide}: Bota` }));
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('starts with the axis that comes in one value, in English too', () => {
    const t = show([BOOTS[0], BOOTS[1]], { locale: 'en' });
    expect(
      screen.getByText(`Boot · ${fill(t.count, { n: 2 })}`, { exact: false })
    ).toBeTruthy();
    expect(
      screen.getByRole<HTMLInputElement>('radio', { name: 'Negro (en)' })
        .checked
    ).toBe(true);
    pick('S');
    expect(lines()).toEqual(['BOTA-NEGRO-S']);
  });
});
