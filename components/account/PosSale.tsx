'use client';

/**
 * «Vender», the first part of the point of sale (FC 076 F4, FC 146): search a product, add it, take
 * the payment and see the receipt. It keeps nothing of its own: the draft and the request on its way
 * live above, so changing part neither loses a half-made sale nor lets it be charged twice. The
 * fields and notices the other parts share live here too.
 *
 * @module
 */
import { Banknote, Plus, Search, Trash2 } from 'lucide-react';
import {
  type Dispatch,
  type SetStateAction,
  type SubmitEvent,
  useId,
} from 'react';
import type { z } from 'zod';
import type { Locale, Messages } from '@/app/i18n';
import type { posProductsSchema } from '@/lib/account/posTypes';
import { listCounterProducts, sell } from '@/lib/api/posClient';
import { fill, formatMoney } from '@/lib/catalog/format';
import { WithThumb } from '../catalog/ProductThumb';
import { ActionNotice, type NoticeState } from '../ui/ActionNotice';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { TextField } from '../ui/TextField';
import { PosReceipt, posFailureText } from './PosReceipt';
import { FoundProducts } from './VariantPicker';

/** `account.pos` texts. */
export type PosTexts = Messages['account']['pos'];

type Product = z.infer<typeof posProductsSchema>['items'][number];

/** One line of the sale being made. */
interface CartLine {
  product: Product;
  quantity: number;
}

const PESOS = /^\d+(\.\d{1,2})?$/;
/** The look of a select of the point of sale. */
export const CONTROL =
  'min-h-11 rounded-md border border-petroleo/30 bg-white px-3 aria-invalid:border-red-700';
/** The frame of a part of the point of sale. */
export const PANEL =
  'flex flex-col gap-3 rounded-xl border border-petroleo/20 p-5';

/**
 * Cents of an amount typed in pesos.
 *
 * @param text - What was typed.
 * @returns The cents, or null when it is not an amount.
 */
export function centsOf(text: string): number | null {
  const typed = text.trim();
  return PESOS.test(typed) ? Math.round(Number(typed) * 100) : null;
}

/**
 * A notice as the page shows it (FC 100 F1): pending while a step runs, then what the API
 * answered. At the till every confirmation carries money to check against the drawer, so it stays
 * until it is closed.
 *
 * @param note - What to say, or null for nothing.
 * @param texts - `account.pos` texts.
 * @param onDismiss - Closes it.
 */
export function NoteLine({
  note,
  texts,
  onDismiss,
}: Readonly<{ note: NoticeState; texts: PosTexts; onDismiss: () => void }>) {
  return note ? (
    <ActionNotice
      tone={note.tone}
      message={note.text}
      dismissLabel={texts.dismiss}
      onDismiss={onDismiss}
      autoDismissMs={null}
    />
  ) : null;
}

/**
 * An amount field in pesos.
 *
 * @param id - The id of the input.
 * @param label - Its label.
 * @param hint - Its description and its example.
 * @param exampleLabel - The word before the example.
 * @param value - What is typed.
 * @param onChange - Called with what is typed.
 */
export function MoneyField({
  id,
  label,
  hint,
  exampleLabel,
  value,
  onChange,
}: Readonly<{
  id: string;
  label: string;
  hint: { description: string; example: string };
  exampleLabel: string;
  value: string;
  onChange: (next: string) => void;
}>) {
  return (
    <TextField
      id={id}
      label={label}
      {...hint}
      exampleLabel={exampleLabel}
      input={{
        inputMode: 'decimal',
        autoComplete: 'off',
        value,
        onChange: (event) => onChange(event.target.value),
      }}
    />
  );
}

/**
 * The store a request names, only when it is known (FC 131).
 *
 * @param store - The store, if the session said which.
 * @returns The field of the request, or nothing.
 */
export const inStore = (store: number | undefined) =>
  store === undefined ? {} : { locationId: store };

/** The payment fields typed at the counter. */
interface PaymentDraft {
  method: 'POS_CASH' | 'POS_CARD_MANUAL';
  tendered: string;
  authCode: string;
  lastFour: string;
  brand: string;
  folio: string;
  email: string;
}

const EMPTY_PAYMENT: PaymentDraft = {
  method: 'POS_CASH',
  tendered: '',
  authCode: '',
  lastFour: '',
  brand: '',
  folio: '',
  email: '',
};

/** The payment as the API takes it. */
function paymentOf(draft: PaymentDraft, total: number) {
  if (draft.method === 'POS_CASH') {
    return {
      method: draft.method,
      tenderedMxnCents: centsOf(draft.tendered) ?? 0,
    };
  }
  return {
    method: draft.method,
    confirmedAmountMxnCents: total,
    terminalAuthCode: draft.authCode.trim(),
    cardLastFour: draft.lastFour.trim(),
    cardBrand: draft.brand.trim(),
    voucherFolio: draft.folio.trim(),
  };
}

/** A sale being made: what was searched, what is in it, how it is paid and what came of it. */
export interface SaleDraft {
  search: string;
  /** What the products in sight were searched with. */
  asked: string;
  products: Product[];
  cart: CartLine[];
  payment: PaymentDraft;
  /** The number of the sale just recorded, whose receipt shows. */
  sold: string | null;
  note: NoticeState;
}

/** A sale not started. */
export const EMPTY_SALE: SaleDraft = {
  search: '',
  asked: '',
  products: [],
  cart: [],
  payment: EMPTY_PAYMENT,
  sold: null,
  note: null,
};

/**
 * The sale: search a product, add it, take the payment.
 *
 * @param texts - `account.pos` texts.
 * @param locale - Language of the page, for names and amounts.
 * @param store - The store, or none when the session did not say.
 * @param draft - The sale being made.
 * @param onDraft - Changes it.
 * @param busy - A request of any part is on its way (T1.5).
 * @param onSend - Sends one request, if no other is on its way.
 */
export function PosSale({
  texts,
  locale,
  store,
  draft,
  onDraft,
  busy,
  onSend,
}: Readonly<{
  texts: PosTexts;
  locale: Locale;
  store: number | undefined;
  draft: SaleDraft;
  onDraft: Dispatch<SetStateAction<SaleDraft>>;
  busy: boolean;
  onSend: (work: () => Promise<void>) => void;
}>) {
  const base = useId();
  const { search, asked, products, cart, payment, sold, note } = draft;
  const change = (patch: Partial<SaleDraft>) =>
    onDraft((now) => ({ ...now, ...patch }));
  const total = cart.reduce(
    (sum, line) => sum + line.product.priceMxnCents * line.quantity,
    0
  );
  // FC 126 O2: a terminal charge only goes back whole, so a final sale on it blocks the rest.
  const finalSales = cart.filter((line) => line.product.allowsReturn === false);
  const mixed = finalSales.length > 0 && finalSales.length < cart.length;
  const money = (cents: number) => formatMoney(cents, 'MXN', locale);
  const nameOf = (product: Product) =>
    locale === 'en' ? product.nameEn : product.nameEs;
  const set = (key: keyof PaymentDraft, value: string) =>
    onDraft((now) => ({ ...now, payment: { ...now.payment, [key]: value } }));

  async function find(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await listCounterProducts(search, store);
    if (!result.ok) {
      change({
        note: { tone: 'error', text: posFailureText(texts, result.reason) },
      });
      return;
    }
    change({ note: null, asked: search, products: result.data.items });
  }

  function add(product: Product) {
    onDraft((now) => ({
      ...now,
      sold: null,
      cart: now.cart.some((line) => line.product.sku === product.sku)
        ? now.cart.map((line) =>
            line.product.sku === product.sku
              ? { ...line, quantity: line.quantity + 1 }
              : line
          )
        : [...now.cart, { product, quantity: 1 }],
    }));
  }

  /** The sale ended: the screen is ready for the next person. */
  function startOver() {
    onDraft(EMPTY_SALE);
    document.getElementById(`${base}-search`)?.focus();
  }

  async function charge() {
    const email = payment.email.trim();
    change({
      note: {
        tone: 'pending',
        text: fill(texts.chargingNotice, { total: money(total) }),
      },
    });
    const result = await sell({
      items: cart.map((line) => ({
        sku: line.product.sku,
        quantity: line.quantity,
      })),
      payment: paymentOf(payment, total),
      ...inStore(store),
      ...(email === '' ? {} : { customerEmail: email }),
    });
    if (!result.ok) {
      change({
        note: { tone: 'error', text: posFailureText(texts, result.reason) },
      });
      return;
    }
    // The draft lives above this part, so it is told even when another one is on screen.
    onDraft({
      ...EMPTY_SALE,
      sold: result.data.orderNumber,
      note: {
        tone: 'success',
        text: fill(texts.sold, {
          number: result.data.orderNumber,
          total: money(result.data.totalMxnCents),
          change: money(result.data.changeMxnCents),
        }),
      },
    });
  }

  const text = (key: 'authCode' | 'lastFour' | 'brand' | 'folio' | 'email') => (
    <TextField
      id={`${base}-${key}`}
      label={texts[key]}
      {...texts.fields[key]}
      exampleLabel={texts.exampleLabel}
      input={{
        autoComplete: 'off',
        value: payment[key],
        onChange: (event) => set(key, event.target.value),
      }}
    />
  );

  return (
    <div className={PANEL}>
      <h3 className="text-lg font-semibold">{texts.saleTitle}</h3>
      <form
        onSubmit={(event) => void find(event)}
        aria-label={texts.searchTitle}
        className="flex flex-col gap-3"
      >
        <TextField
          id={`${base}-search`}
          label={texts.search}
          {...texts.fields.search}
          exampleLabel={texts.exampleLabel}
          input={{
            value: search,
            onChange: (event) => change({ search: event.target.value }),
          }}
        />
        <Button
          icon={Search}
          type="submit"
          variant="secondary"
          className="self-start"
        >
          {texts.searchButton}
        </Button>
      </form>
      <FoundProducts
        products={products}
        asked={asked}
        texts={texts.variants}
        locale={locale}
        unitsOf={(product) => product.available}
      >
        {(product) => (
          <>
            <WithThumb sku={product.sku}>
              {nameOf(product)} · {product.sku} · {money(product.priceMxnCents)}{' '}
              · {fill(texts.available, { n: product.available })}
            </WithThumb>
            <Button
              icon={Plus}
              type="button"
              disabled={busy || product.available < 1}
              onClick={() => add(product)}
              variant="secondary"
              className="self-start"
              aria-label={`${texts.add}: ${product.sku}`}
            >
              {texts.add}
            </Button>
          </>
        )}
      </FoundProducts>
      <NoteLine
        note={note}
        texts={texts}
        onDismiss={() => change({ note: null })}
      />
      {sold && (
        <>
          <PosReceipt key={sold} texts={texts} orderNumber={sold} />
          <Button
            icon={Plus}
            type="button"
            variant="primary"
            className="self-start"
            onClick={startOver}
          >
            {texts.newSale}
          </Button>
        </>
      )}
      {cart.length > 0 && (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            onSend(charge);
          }}
          aria-label={texts.chargeTitle}
          className="flex flex-col gap-3"
        >
          <ul>
            {cart.map((line) => (
              <li
                key={line.product.sku}
                className="flex items-center justify-between gap-2"
              >
                <WithThumb sku={line.product.sku}>
                  {line.quantity} × {nameOf(line.product)}
                </WithThumb>
                <span>
                  {money(line.product.priceMxnCents * line.quantity)}{' '}
                  <Button
                    icon={Trash2}
                    type="button"
                    variant="link"
                    aria-label={`${texts.remove}: ${line.product.sku}`}
                    disabled={busy}
                    onClick={() =>
                      change({ cart: cart.filter((other) => other !== line) })
                    }
                  >
                    {texts.remove}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xl font-semibold">
            {texts.total}: {money(total)}
          </p>
          <Field
            id={`${base}-method`}
            label={texts.method}
            {...texts.fields.method}
            exampleLabel={texts.exampleLabel}
          >
            {(control) => (
              <select
                {...control}
                className={CONTROL}
                value={payment.method}
                onChange={(event) => set('method', event.target.value)}
              >
                <option value="POS_CASH">{texts.cash}</option>
                <option value="POS_CARD_MANUAL">{texts.card}</option>
              </select>
            )}
          </Field>
          {payment.method === 'POS_CASH' ? (
            <>
              <MoneyField
                id={`${base}-tendered`}
                label={texts.tendered}
                hint={texts.fields.tendered}
                exampleLabel={texts.exampleLabel}
                value={payment.tendered}
                onChange={(value) => set('tendered', value)}
              />
              <p>
                {texts.change}:{' '}
                {money(Math.max(0, (centsOf(payment.tendered) ?? 0) - total))}
              </p>
            </>
          ) : (
            <>
              {mixed && (
                <output className="block rounded-xl border-2 border-amber-700 bg-amber-50 p-4">
                  {texts.mixedFinalSale}
                </output>
              )}
              <p>{fill(texts.chargeOnTerminal, { total: money(total) })}</p>
              {text('authCode')}
              {text('lastFour')}
              {text('brand')}
              {text('folio')}
            </>
          )}
          {text('email')}
          <Button
            icon={Banknote}
            type="submit"
            disabled={busy}
            variant="primary"
            className="self-start"
          >
            {busy ? texts.charging : texts.charge}
          </Button>
        </form>
      )}
    </div>
  );
}
