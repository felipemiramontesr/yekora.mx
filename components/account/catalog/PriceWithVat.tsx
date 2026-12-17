'use client';

import { Calculator } from 'lucide-react';
import { useState } from 'react';
import type { Locale } from '@/app/i18n';
import { fill, formatMoney } from '@/lib/catalog/format';
import { netFromGross, splitVat } from '@/lib/catalog/vatCalculator';
import { Field } from '../../ui/Field';
import type { CatalogTexts } from './catalogTexts';
import { FIELD } from './formHelpers';
import { Button } from '../../ui/Button';

/** Cents of a price typed in pesos, or null while it is not a positive amount. */
function centsOf(typed: string): number | null {
  const amount = Number(typed);
  return typed.trim() !== '' && Number.isFinite(amount) && amount > 0
    ? Math.round(amount * 100)
    : null;
}

/**
 * The price of a product with its 16 % VAT in view (FC 085 T2.7): the net price the buyer pays,
 * as the form sends it, with its base and its VAT underneath, and an optional helper that turns a
 * price written before VAT into the net one. The helper only fills the price; it sends nothing.
 *
 * @param texts - `account.catalog` texts.
 * @param label - The label of the price.
 * @param initialCents - The price of the product being edited, or undefined for a new one.
 * @param locale - Language of the page, for the amounts.
 */
export function PriceWithVat({
  texts,
  label,
  initialCents,
  locale,
}: Readonly<{
  texts: CatalogTexts;
  label: string;
  initialCents: number | undefined;
  locale: Locale;
}>) {
  const t = texts.products;
  const words = t.vatCalc;
  const [price, setPrice] = useState(
    initialCents === undefined ? '' : String(initialCents / 100)
  );
  const [gross, setGross] = useState('');
  const money = (cents: number) => formatMoney(cents, 'MXN', locale);
  const cents = centsOf(price);
  const grossCents = centsOf(gross);
  const net = grossCents === null ? null : netFromGross(grossCents);
  const split = cents === null ? null : splitVat(cents);

  return (
    <div className="flex flex-col gap-3">
      <Field
        id="product-priceMxn"
        label={label}
        description={t.fields.priceMxn.description}
        example={t.fields.priceMxn.example}
        exampleLabel={texts.exampleLabel}
      >
        {(control) => (
          <input
            {...control}
            name="price"
            type="number"
            required
            min={0.01}
            step={0.01}
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            className={FIELD}
          />
        )}
      </Field>
      {split !== null && cents !== null && (
        <output className="block text-sm">
          {fill(words.breakdown, {
            base: money(split.base),
            tax: money(split.tax),
            total: money(cents),
          })}
        </output>
      )}
      <Field
        id="product-grossPrice"
        label={words.grossLabel}
        description={words.grossDescription}
        example={words.grossExample}
        exampleLabel={texts.exampleLabel}
      >
        {(control) => (
          <input
            {...control}
            inputMode="decimal"
            value={gross}
            maxLength={12}
            onChange={(event) => setGross(event.target.value)}
            className={FIELD}
          />
        )}
      </Field>
      {net !== null && (
        <Button
          icon={Calculator}
          type="button"
          onClick={() => setPrice((net / 100).toFixed(2))}
          variant="link"
          className="self-start"
        >
          {fill(words.applyGross, { net: money(net) })}
        </Button>
      )}
    </div>
  );
}
