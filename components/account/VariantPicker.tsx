'use client';

/**
 * Products found in the panel, one line per family (FC 148 F4): the till and the transfers between
 * stores list what a search found, and a family of many sizes and colors is one line that opens to
 * choose them. What is chosen is always one SKU. A SKU or a bar code written whole is shown by
 * itself, ready to be taken.
 *
 * @module
 */
import { ChevronDown, ChevronUp } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import type { VariantFields } from '@/lib/account/inventoryTypes';
import {
  type Choice,
  chosenVariant,
  firstChoice,
  stateOfValue,
  withValue,
} from '@/lib/catalog/familySelection';
import { fill } from '@/lib/catalog/format';
import { WithThumb } from '../catalog/ProductThumb';
import { Button } from '../ui/Button';

/** The words of the choice (`account.pos.variants`, `account.inventory.variants`). */
type PickerTexts = Messages['account']['pos']['variants'];

/** A product as these lists need it. */
type FoundProduct = VariantFields & {
  sku: string;
  nameEs: string;
  nameEn: string;
};

/** What a family is called. */
type Family = NonNullable<VariantFields['family']>;

/** A property the products of a family differ by, with the values they have of it. */
interface FamilyAxis {
  groupCode: string;
  groupName: string;
  values: { valueCode: string; valueName: string }[];
}

/** A line of a list: a product, or a family with those of its products that are in the list. */
type Entry<P> = { product: P } | { family: Family; products: P[] };

/** The value a product has of each axis, as the choice of a variant reads it. */
const valuesOf = ({ values = [] }: VariantFields, locale: Locale) =>
  values.map((value) => ({
    groupCode: String(value.axisId),
    groupName: locale === 'en' ? value.axisEn : value.axisEs,
    valueCode: String(value.valueId),
    valueName: locale === 'en' ? value.valueEn : value.valueEs,
  }));

/**
 * The axes of some products of one family, each with the values they have of it in the order the
 * store set: S before M before L.
 *
 * @param products - Products of one family, one at least.
 * @param locale - The language of the names.
 * @returns The axes, in their order.
 */
export function axesOf(
  products: readonly VariantFields[],
  locale: Locale
): FamilyAxis[] {
  const all = products
    .flatMap(({ values = [] }) => values)
    .sort((a, b) => a.position - b.position || a.valueId - b.valueId);
  return valuesOf(products[0], locale).map(({ groupCode, groupName }) => {
    const own = all.filter(({ axisId }) => String(axisId) === groupCode);
    const names = new Map(
      valuesOf({ values: own }, locale).map((value) => [
        value.valueCode,
        value.valueName,
      ])
    );
    return {
      groupCode,
      groupName,
      values: [...names].map(([valueCode, valueName]) => ({
        valueCode,
        valueName,
      })),
    };
  });
}

/**
 * Gathers the products of each family in one entry, where the first of them was. One whose SKU or bar
 * code is exactly what was asked goes first and by itself: whoever scans a box wants that box.
 *
 * @param products - The products, in the order of the list.
 * @param asked - What was searched.
 * @returns The entries.
 */
export function groupFamilies<P extends VariantFields & { sku: string }>(
  products: readonly P[],
  asked: string
): Entry<P>[] {
  const words = asked.trim().toLowerCase();
  const isAsked = ({ sku, barcode }: P) =>
    words !== '' &&
    (sku.toLowerCase() === words || barcode?.toLowerCase() === words);
  const entries: Entry<P>[] = products
    .filter(isAsked)
    .map((product) => ({ product }));
  const families = new Map<number, P[]>();
  for (const product of products.filter((one) => !isAsked(one))) {
    const { family } = product;
    const members = family && families.get(family.id);
    if (members) members.push(product);
    else if (family) {
      const started = [product];
      families.set(family.id, started);
      entries.push({ family, products: started });
    } else entries.push({ product });
  }
  return entries;
}

/** One line of the list: what the product is and what can be done with it. */
const LINE = 'flex flex-wrap items-center justify-between gap-2';

/** What the list and its parts share. */
interface PickerProps<P> {
  texts: PickerTexts;
  locale: Locale;
  /** The units left of a product, or undefined where they are not to be told. */
  unitsOf: (product: P) => number | undefined;
  /** What a line says of one product, with what can be done with it. */
  children: (product: P) => ReactNode;
}

/**
 * The choice of one product of a family: a group of chips per axis, 44 px at least, where the arrows
 * move and a reader says which is chosen, which is sold out and which is not made. Below, the
 * product the choice makes, said aloud when it changes.
 *
 * @param products - The products to choose from, all of one family.
 * @param texts - The words of the choice.
 * @param locale - Language of the page.
 * @param unitsOf - The units left of a product, or undefined where they are not to be told.
 * @param children - What is shown of the product chosen.
 */
export function VariantPicker<P extends FoundProduct>({
  products,
  texts,
  locale,
  unitsOf,
  children,
}: Readonly<PickerProps<P> & { products: readonly P[] }>) {
  const base = useId();
  const axes = axesOf(products, locale);
  const variants = products.map((product) => ({
    product,
    variantValues: valuesOf(product, locale),
    availability:
      (unitsOf(product) ?? 1) > 0 ? ('ok' as const) : ('none' as const),
  }));
  const [choice, setChoice] = useState<Choice>(() => firstChoice(axes));
  const chosen = chosenVariant(variants, axes, choice);
  const options = new Intl.ListFormat(locale).format(
    axes.map(({ groupName }) => groupName.toLocaleLowerCase(locale))
  );

  return (
    <div className="flex flex-col gap-3 rounded-lg bg-petroleo/5 p-3">
      {axes.map(({ groupCode, groupName, values }) => (
        <fieldset key={groupCode} className="min-w-0">
          <legend className="font-semibold">{groupName}</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {values.map(({ valueCode, valueName }) => {
              const state = stateOfValue(
                variants,
                choice,
                groupCode,
                valueCode
              );
              const isThere = state === 'available';
              return (
                <label
                  key={valueCode}
                  className={`relative flex min-h-11 min-w-11 cursor-pointer flex-col items-center justify-center rounded-lg border px-3 leading-tight has-[:checked]:bg-petroleo has-[:checked]:text-marfil has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ocre ${isThere ? 'border-petroleo/40 bg-white' : 'border-dashed border-petroleo/60'}`}
                >
                  <input
                    type="radio"
                    name={`${base}-${groupCode}`}
                    checked={choice[groupCode] === valueCode}
                    onChange={() =>
                      setChoice(
                        withValue(variants, axes, choice, groupCode, valueCode)
                      )
                    }
                    className="sr-only"
                  />
                  <span>{valueName}</span>
                  {!isThere && (
                    <>
                      {' '}
                      <span className="text-xs">{texts[state]}</span>
                    </>
                  )}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
      <div aria-live="polite" className={LINE}>
        {chosen ? (
          children(chosen.product)
        ) : (
          <p>{fill(texts.waiting, { options })}</p>
        )}
      </div>
    </div>
  );
}

/** The line of a family, which opens to choose one of its products. */
function FamilyLine<P extends FoundProduct>({
  family,
  products,
  opened,
  ...picker
}: Readonly<
  PickerProps<P> & {
    family: Family;
    products: readonly P[];
    /** Whether it starts open: nothing else was found. */
    opened: boolean;
  }
>) {
  const { texts, locale } = picker;
  const [open, setOpen] = useState(opened);
  const name = locale === 'en' ? family.nameEn : family.nameEs;
  const word = open ? texts.hide : texts.choose;
  return (
    <li className="flex flex-col gap-2">
      <div className={LINE}>
        <WithThumb sku={products[0].sku}>
          {name} · {fill(texts.count, { n: products.length })}
        </WithThumb>
        <Button
          icon={open ? ChevronUp : ChevronDown}
          aria-expanded={open}
          aria-label={`${word}: ${name}`}
          onClick={() => setOpen(!open)}
        >
          {word}
        </Button>
      </div>
      {open && <VariantPicker {...picker} products={products} />}
    </li>
  );
}

/**
 * The list of what a search found, one line per loose product and one per family.
 *
 * @param products - What was found.
 * @param asked - What was searched.
 * @param picker - The words, the language, the units of each product and what a line says of it.
 */
export function FoundProducts<P extends FoundProduct>({
  products,
  asked,
  ...picker
}: Readonly<PickerProps<P> & { products: readonly P[]; asked: string }>) {
  const entries = groupFamilies(products, asked);
  return (
    <ul className="flex flex-col gap-2">
      {entries.map((entry) => {
        // One product of a family has nothing to choose.
        const only = 'product' in entry ? entry.product : entry.products[0];
        return 'product' in entry || entry.products.length === 1 ? (
          <li key={only.sku} className={LINE}>
            {picker.children(only)}
          </li>
        ) : (
          <FamilyLine
            key={`${asked}-${entry.family.id}`}
            {...picker}
            {...entry}
            opened={entries.length === 1}
          />
        );
      })}
    </ul>
  );
}
