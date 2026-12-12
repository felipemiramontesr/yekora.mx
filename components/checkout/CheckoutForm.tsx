'use client';

import Link from 'next/link';
import {
  type ComponentProps,
  type SubmitEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import type { Locale, Messages } from '@/app/i18n';
import { accountPath } from '@/lib/account/accountPaths';
import type { AddressView } from '@/lib/account/addressTypes';
import { listAddresses } from '@/lib/api/accountDataClient';
import { type CheckoutFailure, submitCheckout } from '@/lib/api/checkoutClient';
import {
  type CheckoutValues,
  EMPTY_VALUES,
  FIELD_ORDER,
  type FieldErrors,
  type FieldName,
  nothingToBuy,
  type PaymentMethodCode,
  readiness,
  validateCheckout,
} from '@/lib/checkout/checkoutForm';
import { isGatewayUrl } from '@/lib/checkout/gateway';
import { rememberOrder } from '@/lib/checkout/orderAccess';
import { fill, formatMoney } from '@/lib/catalog/format';
import { routeFor } from '@/lib/routes';
import { CartSummary, StateSelect } from '../cart/CartSummary';
import { useCartLines, useCartQuote, useDeliveryState } from '../cart/useCart';
import { useStoreMaintenance } from '../maintenance/MaintenanceBanner';
import { useHeaderAccount } from '../useHeaderAccount';
import { NoticeSlot, type NoticeState } from '../ui/ActionNotice';
import { Field } from '../ui/Field';
import { TextField } from '../ui/TextField';
import { CouponField } from './CouponField';
import {
  addressValues,
  FieldError,
  OTHER_ADDRESS,
  PaymentMethodPicker,
  SavedAddressPicker,
} from './CheckoutFields';

/** Props of {@link CheckoutForm}. */
interface CheckoutFormProps {
  /** Language of the page. */
  locale: Locale;
  /** `checkout` texts. */
  messages: Messages['checkout'];
  /** `cart` texts (the summary). */
  cartMessages: Messages['cart'];
  /** `catalog.price` texts. */
  priceMessages: Messages['catalog']['price'];
}

/** Refusals after which the total shown is stale: the cart is quoted again. */
const REQUOTE = new Set<CheckoutFailure>([
  'PRICE_CHANGED',
  'INSUFFICIENT_STOCK',
  'EMPTY_OR_UNAVAILABLE_CART',
  'UNSERVICEABLE_DESTINATION',
  // FC 085: a coupon that no longer applies: the cart is quoted again and says why.
  'COUPON_NOT_FOUND',
  'COUPON_INACTIVE',
  'COUPON_EXPIRED_OR_NOT_STARTED',
  'COUPON_MIN_SUBTOTAL_NOT_MET',
  'COUPON_USAGE_LIMIT_REACHED',
  'COUPON_CUSTOMER_LIMIT_REACHED',
  'COUPON_MIN_CHARGE_REJECT',
]);

type Phase =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | { kind: 'failed'; reason: CheckoutFailure };

/** The text inputs of the form, in order, with their browser hints. */
const TEXT_FIELDS: {
  name: keyof CheckoutValues;
  group: 'contact' | 'address';
  input: ComponentProps<typeof TextField>['input'];
}[] = [
  {
    name: 'name',
    group: 'contact',
    input: { autoComplete: 'name', maxLength: 120 },
  },
  {
    name: 'email',
    group: 'contact',
    input: { type: 'email', autoComplete: 'email', maxLength: 254 },
  },
  {
    name: 'phone',
    group: 'contact',
    input: {
      type: 'tel',
      autoComplete: 'tel-national',
      inputMode: 'numeric',
      maxLength: 10,
    },
  },
  {
    name: 'street',
    group: 'address',
    input: { autoComplete: 'address-line1', maxLength: 120 },
  },
  { name: 'exteriorNumber', group: 'address', input: { maxLength: 20 } },
  {
    name: 'interiorNumber',
    group: 'address',
    input: { autoComplete: 'address-line2', maxLength: 20 },
  },
  {
    name: 'neighborhood',
    group: 'address',
    input: { autoComplete: 'address-level3', maxLength: 120 },
  },
  {
    name: 'municipality',
    group: 'address',
    input: { autoComplete: 'address-level2', maxLength: 120 },
  },
  {
    name: 'postalCode',
    group: 'address',
    input: { autoComplete: 'postal-code', inputMode: 'numeric', maxLength: 5 },
  },
  { name: 'references', group: 'address', input: { maxLength: 200 } },
];

/** Element that receives focus for a field's error. */
function focusTarget(base: string, field: FieldName): string {
  return field === 'method' ? `${base}-method-CARD` : `${base}-${field}`;
}

/**
 * Guest checkout (FC 012 F3): contact, delivery address, payment method and consent, next to
 * the cart's live quote. The address's state is the remembered delivery state, so the total
 * always matches the address (the checkout address prevails, FC 012 §5). Paying validates with
 * the API's schema, asks `POST /v1/checkout`, keeps the order's access in this tab and goes to
 * the processor's page only if it is Stripe's or Mercado Pago's.
 */
export function CheckoutForm({
  locale,
  messages,
  cartMessages,
  priceMessages,
}: Readonly<CheckoutFormProps>) {
  const base = useId();
  const lines = useCartLines();
  const [stateCode, setStateCode] = useDeliveryState();
  const [revision, setRevision] = useState(0);
  // FC 085: the coupon the buyer asked for; the quote judges it and says why when it does not apply.
  const [coupon, setCoupon] = useState<string | null>(null);
  const quote = useCartQuote(lines, locale, stateCode, revision, coupon);
  const [values, setValues] = useState<CheckoutValues>(EMPTY_VALUES);
  const [method, setMethod] = useState<PaymentMethodCode | null>(null);
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  // FC 051 T1.4: a signed-in buyer starts with their contact and their saved addresses.
  const { user } = useHeaderAccount();
  const [book, setBook] = useState<{
    items: AddressView[];
    max: number;
  } | null>(null);
  const [choice, setChoice] = useState<string | null>(null);
  const [keep, setKeep] = useState(false);
  // FC 054 T1.3: a signed-in buyer paying by card may ask Stripe to keep the card for next time.
  const [keepCard, setKeepCard] = useState(false);
  const loadedFor = useRef<string | null>(null);
  // FC 099 F2: during a maintenance window the form stays readable, but paying waits.
  const closed = useStoreMaintenance().active;

  useEffect(() => {
    if (!user || loadedFor.current === user.id) return;
    loadedFor.current = user.id;
    setValues((current) => ({
      ...current,
      name: current.name || user.fullName,
      email: current.email || user.email,
      phone: current.phone || (user.phone ?? ''),
    }));
    void listAddresses().then((result) => {
      if (!result.ok) return;
      setBook(result.data);
      const ready = result.data.items.filter((address) => address.isComplete);
      const first = ready.find((address) => address.isDefault) ?? ready[0];
      if (first) {
        setChoice(first.id);
        setValues((current) => ({ ...current, ...addressValues(first) }));
        setStateCode(first.stateCode);
      }
    });
  }, [user, setStateCode]);

  const saved = book?.items.filter((address) => address.isComplete) ?? [];
  /** Typing a new address, with room in the book: the buyer may keep it. */
  const canKeep =
    book !== null &&
    book.items.length < book.max &&
    (saved.length === 0 || choice === OTHER_ADDRESS);

  /** Offered to a signed-in buyer who pays by card: nobody else has an account to keep it in. */
  const canKeepCard = user !== null && method === 'CARD';

  function choose(next: string) {
    setChoice(next);
    const address = saved.find((candidate) => candidate.id === next) ?? null;
    setValues((current) => ({ ...current, ...addressValues(address) }));
    if (address) setStateCode(address.stateCode);
  }

  if (lines.length === 0) {
    return (
      <div data-checkout-empty className="flex flex-col items-start gap-4">
        <p className="text-xl font-semibold">{messages.empty.title}</p>
        <p className="text-petroleo/80">{messages.empty.text}</p>
        <Link
          href={routeFor('catalog', locale)}
          className="inline-flex min-h-11 items-center rounded-md bg-petroleo px-6 font-semibold text-marfil"
        >
          {messages.empty.cta}
        </Link>
      </div>
    );
  }

  if (nothingToBuy(quote)) {
    return (
      <div
        data-checkout-unavailable
        className="flex flex-col items-start gap-4"
      >
        <p className="text-xl font-semibold">{messages.unavailable.title}</p>
        <p className="text-petroleo/80">{messages.unavailable.text}</p>
        <div className="flex flex-wrap gap-3">
          <Link
            href={routeFor('cart', locale)}
            className="inline-flex min-h-11 items-center rounded-md bg-petroleo px-6 font-semibold text-marfil"
          >
            {messages.unavailable.cart}
          </Link>
          <Link
            href={routeFor('catalog', locale)}
            className="inline-flex min-h-11 items-center rounded-md border border-petroleo px-6 font-semibold"
          >
            {messages.unavailable.catalog}
          </Link>
        </div>
      </div>
    );
  }

  const ready = readiness(quote, stateCode);
  const total = quote.quote?.summary.totalMxnCents ?? 0;
  const errorText = (field: FieldName) => {
    const key = errors[field];
    return key && messages.errors[key as keyof typeof messages.errors];
  };
  const update = (field: keyof CheckoutValues) => (value: string) =>
    setValues((current) => ({ ...current, [field]: value }));

  async function pay(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const check = validateCheckout({
      values,
      stateCode,
      method,
      consent,
      lines,
      expectedTotalMxnCents: total,
      saveAddress: keep && canKeep,
      savePaymentMethod: keepCard && canKeepCard,
    });
    if (!check.ok) {
      setErrors(check.errors);
      // Every refusal names a field: the buyer's lines and total come from the cart itself.
      const first = FIELD_ORDER.find(
        (field) => check.errors[field]
      ) as FieldName;
      document.getElementById(focusTarget(base, first))?.focus();
      return;
    }
    setErrors({});
    if (ready !== 'ready' || closed) return;
    setPhase({ kind: 'submitting' });
    // Only a coupon the quote applied travels: the total the buyer saw already holds it.
    const quoted = quote.quote?.summary.coupon;
    const result = await submitCheckout(
      quoted?.refusal === null
        ? { ...check.request, couponCode: quoted.code }
        : check.request,
      locale
    );
    if (result.ok && isGatewayUrl(result.session.redirectUrl)) {
      rememberOrder({
        orderNumber: result.session.orderNumber,
        accessToken: result.session.accessToken,
        redirectUrl: result.session.redirectUrl,
      });
      globalThis.location.assign(result.session.redirectUrl);
      return;
    }
    const reason = result.ok ? 'invalid' : result.reason;
    if (REQUOTE.has(reason)) setRevision((current) => current + 1);
    setPhase({ kind: 'failed', reason });
  }

  const submitting = phase.kind === 'submitting';
  const hasErrors = Object.keys(errors).length > 0;
  return (
    <form
      noValidate
      onSubmit={pay}
      className="grid gap-10 lg:grid-cols-[1fr_22rem] lg:items-start"
    >
      <div className="flex flex-col gap-8">
        {hasErrors && (
          <p role="alert" className="font-medium text-red-800">
            {messages.errors.summary}
          </p>
        )}
        {(['contact', 'address'] as const).map((group) => (
          <fieldset key={group} className="flex flex-col gap-4">
            <legend className="text-lg font-semibold">
              {messages[group].legend}
            </legend>
            {group === 'contact' && user && (
              <p className="text-sm text-petroleo/80">
                {messages.saved.profile}
              </p>
            )}
            {group === 'address' && saved.length > 0 && (
              <SavedAddressPicker
                id={`${base}-saved`}
                addresses={saved}
                value={choice}
                onChange={choose}
                manageHref={accountPath(routeFor('account', locale), {
                  tab: 'profile',
                  orderNumber: null,
                })}
                messages={messages.saved}
              />
            )}
            {TEXT_FIELDS.filter((field) => field.group === group).map(
              ({ name, input }) => (
                <TextField
                  key={name}
                  id={`${base}-${name}`}
                  label={(messages[group] as Record<string, string>)[name]}
                  {...messages.fields[name]}
                  exampleLabel={messages.fields.exampleLabel}
                  error={errorText(name)}
                  input={{
                    ...input,
                    value: values[name],
                    onChange: (event) => update(name)(event.target.value),
                  }}
                />
              )
            )}
            {group === 'address' && (
              <Field
                id={`${base}-stateCode`}
                label={messages.address.state}
                {...messages.fields.stateCode}
                exampleLabel={messages.fields.exampleLabel}
                error={errorText('stateCode')}
              >
                {(control) => (
                  <StateSelect
                    id={control.id}
                    locale={locale}
                    value={stateCode}
                    onChange={setStateCode}
                    placeholder={cartMessages.shipping.choose}
                    extra={{
                      autoComplete: 'address-level1',
                      'aria-invalid': control['aria-invalid'],
                      'aria-describedby': control['aria-describedby'],
                    }}
                  />
                )}
              </Field>
            )}
            {group === 'address' && canKeep && (
              <label className="flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  checked={keep}
                  onChange={(event) => setKeep(event.target.checked)}
                  className="size-5 accent-petroleo"
                />
                {messages.saved.save}
              </label>
            )}
          </fieldset>
        ))}
        <PaymentMethodPicker
          id={`${base}-method`}
          value={method}
          onChange={setMethod}
          error={errorText('method')}
          messages={messages.method}
        />
        {canKeepCard && (
          <div className="flex flex-col gap-1">
            <p className="text-sm text-petroleo/80">
              {messages.saved.quickPay}
            </p>
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                checked={keepCard}
                onChange={(event) => setKeepCard(event.target.checked)}
                aria-describedby={`${base}-keep-card-hint`}
                className="size-5 accent-petroleo"
              />
              {messages.saved.saveCard}
            </label>
            <p
              id={`${base}-keep-card-hint`}
              className="text-sm text-petroleo/80"
            >
              {messages.saved.saveCardHint}
            </p>
          </div>
        )}
        {/* FC 082 (LFPDPPP 16-II): the simplified notice, before accepting and paying. */}
        <p className="text-sm text-petroleo/80">
          {messages.privacyNotice.before}
          <a
            href={routeFor('privacy', locale)}
            target="_blank"
            rel="noopener"
            className="underline"
          >
            {messages.privacyNotice.link}
          </a>
          {messages.privacyNotice.after}
        </p>
        <div className="flex flex-col gap-1">
          <div className="flex items-start gap-3">
            <input
              id={`${base}-consent`}
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
              aria-invalid={errors.consent ? true : undefined}
              aria-describedby={
                errors.consent ? `${base}-consent-error` : undefined
              }
              className="mt-1 size-5 shrink-0 accent-petroleo"
            />
            <label htmlFor={`${base}-consent`} className="text-sm">
              {messages.consent.before}
              <a
                href={routeFor('privacy', locale)}
                target="_blank"
                rel="noopener"
                className="underline"
              >
                {messages.consent.privacy}
              </a>
              {messages.consent.and}
              <a
                href={routeFor('terms', locale)}
                target="_blank"
                rel="noopener"
                className="underline"
              >
                {messages.consent.terms}
              </a>
              {messages.consent.after}
            </label>
          </div>
          {errors.consent && (
            <FieldError id={`${base}-consent-error`}>
              {errorText('consent')}
            </FieldError>
          )}
        </div>
      </div>
      <aside className="flex flex-col gap-4 lg:sticky lg:top-24">
        <CartSummary
          locale={locale}
          state={quote}
          stateCode={stateCode}
          onStateChange={setStateCode}
          messages={cartMessages}
          priceMessages={priceMessages}
          stateSelect={false}
        />
        <CouponField
          texts={cartMessages.coupon}
          exampleLabel={messages.fields.exampleLabel}
          locale={locale}
          applied={coupon}
          onApply={setCoupon}
          coupon={quote.quote?.summary.coupon}
        />
        <button
          type="submit"
          disabled={submitting || closed || ready !== 'ready'}
          aria-describedby={`${base}-pay-status`}
          className="min-h-12 rounded-md bg-petroleo px-6 font-semibold text-marfil disabled:cursor-not-allowed disabled:opacity-60"
        >
          {fill(messages.pay, {
            total: formatMoney(total, 'MXN', locale),
          })}
        </button>
        {/* What the payment is doing, or why it was refused, in the store's one notice. */}
        <NoticeSlot
          notice={payNotice(phase, total, locale, messages, cartMessages)}
          dismissLabel={messages.dismiss}
          onDismiss={() => setPhase({ kind: 'idle' })}
        />
        {/* What the button waits for, before anything is sent. */}
        <output
          id={`${base}-pay-status`}
          aria-live="polite"
          className="block text-sm"
        >
          {statusText(closed, ready, messages)}
        </output>
        <p className="text-xs text-petroleo/80">{messages.secure}</p>
        <Link
          href={routeFor('cart', locale)}
          className="text-sm underline underline-offset-4"
        >
          {messages.backToCart}
        </Link>
      </aside>
    </form>
  );
}

/**
 * The notice of the payment (FC 100 F2): the amount while the order is being prepared, then the
 * refusal by its own words; nothing before the buyer pays. Success is the gateway's page itself.
 */
function payNotice(
  phase: Phase,
  total: number,
  locale: Locale,
  messages: Messages['checkout'],
  cartMessages: Messages['cart']
): NoticeState {
  if (phase.kind === 'idle') return null;
  if (phase.kind === 'submitting') {
    const amount = formatMoney(total, 'MXN', locale);
    return {
      tone: 'pending',
      text: fill(messages.submitting, { total: amount }),
    };
  }
  const { reason } = phase;
  const couponErrors = cartMessages.coupon.errors;
  const text =
    reason in couponErrors
      ? couponErrors[reason as keyof typeof couponErrors]
      : messages.outcome[reason as keyof Messages['checkout']['outcome']];
  return { tone: 'error', text };
}

/** What the line under the pay button says before anything is sent: a maintenance window or what is missing. */
function statusText(
  closed: boolean,
  ready: ReturnType<typeof readiness>,
  messages: Messages['checkout']
): string | null {
  if (closed) return messages.outcome.STORE_MAINTENANCE;
  return ready === 'ready' ? null : messages.notReady[ready];
}
