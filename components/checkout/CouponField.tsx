'use client';

import { Check, X } from 'lucide-react';
import { useId, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import type { CartQuote } from '@/lib/cart/cartTypes';
import { fill, formatMoney } from '@/lib/catalog/format';
import { Field } from '../ui/Field';
import { Button } from '../ui/Button';

/** The words of the coupon (`cart.coupon`). */
type CouponTexts = Messages['cart']['coupon'];

/**
 * What the buyer reads about the coupon of the quote (FC 085 T2.8): applied with its discount
 * (and the note when it was clipped to keep the $10.00 minimum), or why not, in the language of
 * the page. Never silent. A coupon for something that is not in the cart says so, instead of
 * blaming the amount of the order (FC 113 T1.3).
 */
function couponNote(
  texts: CouponTexts,
  coupon: CartQuote['summary']['coupon'],
  locale: Locale
): { applied: boolean; text: string; clipped: boolean } | null {
  if (coupon === undefined) return null;
  if (coupon.refusal === null) {
    return {
      applied: true,
      text: fill(texts.applied, {
        code: coupon.code,
        discount: formatMoney(coupon.discountMxnCents, 'MXN', locale),
      }),
      clipped: coupon.clippedToFloor,
    };
  }
  return {
    applied: false,
    text: coupon.scopeMismatch
      ? texts.scopeMismatch
      : texts.errors[coupon.refusal],
    clipped: false,
  };
}

/**
 * The coupon of the checkout (FC 085): a guided field, «Aplicar» to ask the quote for it and
 * «Quitar» to drop it. The quote is the only judge: this field only carries the code.
 *
 * @param texts - `cart.coupon` texts.
 * @param exampleLabel - The word that introduces an example.
 * @param locale - Language of the page, for the amounts.
 * @param applied - The code asked for, or null.
 * @param onApply - Asks the quote for a code, or for none.
 * @param coupon - What the latest quote said about it.
 */
export function CouponField({
  texts,
  exampleLabel,
  locale,
  applied,
  onApply,
  coupon,
}: Readonly<{
  texts: CouponTexts;
  exampleLabel: string;
  locale: Locale;
  applied: string | null;
  onApply: (code: string | null) => void;
  coupon: CartQuote['summary']['coupon'];
}>) {
  const base = useId();
  const [typed, setTyped] = useState('');
  const note = applied === null ? null : couponNote(texts, coupon, locale);
  return (
    <div className="flex flex-col gap-2">
      <Field
        id={`${base}-coupon`}
        label={texts.label}
        description={texts.description}
        example={texts.example}
        exampleLabel={exampleLabel}
      >
        {(control) => (
          <input
            {...control}
            value={typed}
            maxLength={32}
            autoCapitalize="characters"
            onChange={(event) => setTyped(event.target.value)}
            className="min-h-11 rounded-md border border-petroleo/30 bg-white px-3"
          />
        )}
      </Field>
      <div className="flex flex-wrap gap-3">
        <Button
          icon={Check}
          type="button"
          disabled={typed.trim() === ''}
          onClick={() => onApply(typed.trim())}
          variant="secondary"
        >
          {texts.apply}
        </Button>
        {applied !== null && (
          <Button
            icon={X}
            type="button"
            onClick={() => {
              setTyped('');
              onApply(null);
            }}
            variant="link"
          >
            {texts.remove}
          </Button>
        )}
      </div>
      <output aria-live="polite" className="block text-sm">
        {note && (
          <span className={note.applied ? '' : 'text-red-800'}>
            {note.text}
          </span>
        )}
        {note?.clipped && <span className="block">{texts.clippedNote}</span>}
      </output>
    </div>
  );
}
