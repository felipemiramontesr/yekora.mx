'use client';

import {
  Archive,
  ArchiveRestore,
  Pencil,
  Plus,
  Save,
  SearchX,
  X,
} from 'lucide-react';
import {
  type ComponentType,
  type ReactNode,
  type SubmitEvent,
  useId,
  useState,
} from 'react';
import type { Locale, Messages } from '@/app/i18n';
import { listStock } from '@/lib/api/inventoryClient';
import {
  createCoupon,
  createPromotion,
  listCoupons,
  listPromotions,
  patchCoupon,
  patchPromotion,
  type PricingFailure,
} from '@/lib/api/pricingClient';
import { mexicoToUtc, utcToMexico } from '@/lib/account/mexicoTime';
import {
  COUPON_SCOPES,
  type CouponDraft,
  type CouponScopeChoice,
  couponStateAt,
  couponTermsOf,
  pesosToCents,
} from '@/lib/account/pricingForm';
import {
  type Coupon,
  COUPON_CODE_PATTERN,
  DISCOUNT_TYPES,
  normalizeCouponCode,
  type Promotion,
} from '@/lib/account/pricingTypes';
import { fill, formatMoney } from '@/lib/catalog/format';
import { ActionNotice, type NoticeState } from '../ui/ActionNotice';
import { CursorPager, useCursorStack } from '../ui/CursorPager';
import { SearchBox, useServerSearch } from '../ui/DataTable';
import { Field } from '../ui/Field';
import {
  ConsoleTabs,
  ListState,
  useKeyedWrite,
  WriteNotice,
  useListPage,
} from './consoleParts';
import { FIELD } from './usersShared';
import { WithThumb } from '../catalog/ProductThumb';
import { Button } from '../ui/Button';

/** The words of the console (`account.pricing`). */
type PricingTexts = Messages['account']['pricing'];

/** What every part of the console reads. */
interface Words {
  texts: PricingTexts;
  pager: Messages['account']['cursorPager'];
  /** The word that introduces an example, and the one shown while a list arrives. */
  exampleLabel: string;
  loading: string;
  locale: Locale;
  /** The name of each discipline, by its slug (FC 113). */
  disciplines: Messages['account']['catalog']['products']['disciplineNames'];
}

/** The words of a refusal: by name, the network and the permission; the rest generic. */
function failureText(texts: PricingTexts, reason: PricingFailure): string {
  if (reason === 'offline' || reason === 'timeout') return texts.errors.NETWORK;
  if (reason === 'PERMISSION_DENIED') return texts.errors.PRICING_FORBIDDEN;
  return reason in texts.errors
    ? texts.errors[reason as keyof PricingTexts['errors']]
    : texts.errors.GENERIC;
}

/** How the lists of the console read a refusal, and the notice of a cursor gone stale. */
const refusalsOf = (texts: PricingTexts) => ({
  describe: (reason: PricingFailure) => failureText(texts, reason),
  invalidCursor: texts.errors.INVALID_CURSOR,
});

/** A time of Mexico City as the console shows it: `2026-12-05 00:00`. */
const shownTime = (iso: string) => utcToMexico(iso).replace('T', ' ');

/** A write of the console, sent once per request (T2.7). */
const useWrite = (texts: PricingTexts) =>
  useKeyedWrite((reason: PricingFailure) => failureText(texts, reason));

/** One guided field of the console (FC 050): label, hint and example from its words. */
function Guided({
  words,
  name,
  children,
}: Readonly<{
  words: Words;
  name:
    | 'sku'
    | 'promoPrice'
    | 'startsAt'
    | 'endsAt'
    | 'code'
    | 'type'
    | 'value'
    | 'minSubtotal'
    | 'maxDiscount'
    | 'maxUses'
    | 'maxUsesPerCustomer'
    | 'scope'
    | 'scopeSku'
    | 'scopeDiscipline';
  children: Parameters<typeof Field>[0]['children'];
}>) {
  const base = useId();
  const { texts } = words;
  return (
    <Field
      id={`${base}-${name}`}
      label={texts[`${name}Label`]}
      description={texts[`${name}Description`]}
      example={texts[`${name}Example`]}
      exampleLabel={words.exampleLabel}
    >
      {children}
    </Field>
  );
}

/** The window of an offer or a coupon: two times of Mexico City, sent in UTC (T2.11). */
function WindowFields({
  words,
  window,
  onChange,
}: Readonly<{
  words: Words;
  window: { startsAt: string; endsAt: string };
  onChange: (next: { startsAt: string; endsAt: string }) => void;
}>) {
  return (
    <>
      {(['startsAt', 'endsAt'] as const).map((name) => (
        <Guided key={name} words={words} name={name}>
          {(control) => (
            <input
              {...control}
              type="datetime-local"
              value={window[name]}
              onChange={(event) =>
                onChange({ ...window, [name]: event.target.value })
              }
              className={FIELD}
            />
          )}
        </Guided>
      ))}
    </>
  );
}

/** The buttons of a form: save (busy while it waits) and cancel. */
function FormButtons({
  texts,
  busy,
  ready,
  onCancel,
}: Readonly<{
  texts: PricingTexts;
  busy: boolean;
  ready: boolean;
  onCancel: () => void;
}>) {
  return (
    <div className="flex flex-wrap gap-3">
      <Button
        icon={Save}
        type="submit"
        disabled={!ready || busy}
        aria-busy={busy}
        variant="primary"
        className="self-start"
      >
        {busy ? texts.saving : texts.save}
      </Button>
      <Button
        icon={X}
        type="button"
        onClick={onCancel}
        disabled={busy}
        variant="link"
        className="self-start"
      >
        {texts.cancel}
      </Button>
    </div>
  );
}

/** The SKU's product id, read from the stock list; null when no product has that exact SKU. */
async function productIdOf(sku: string): Promise<number | null> {
  const found = await listStock({ q: sku });
  if (!found.ok) return null;
  return found.data.items.find((row) => row.sku === sku)?.productId ?? null;
}

/**
 * The form of an offer, new or changed (T1.1): the product by its SKU (fixed once the offer
 * exists), the price in pesos and the window in Mexico City's time.
 */
function PromotionForm({
  words,
  current,
  onSaved,
  onCancel,
}: Readonly<{
  words: Words;
  current: Promotion | null;
  onSaved: (text: string) => void;
  onCancel: () => void;
}>) {
  const { texts, locale } = words;
  const write = useWrite(texts);
  const [sku, setSku] = useState(current?.sku ?? '');
  const [price, setPrice] = useState(
    current ? String(current.promoPriceMxnCents / 100) : ''
  );
  const [window, setWindow] = useState({
    startsAt: current ? utcToMexico(current.startsAt) : '',
    endsAt: current ? utcToMexico(current.endsAt) : '',
  });
  const cents = pesosToCents(price);
  const startsAt = mexicoToUtc(window.startsAt);
  const endsAt = mexicoToUtc(window.endsAt);
  const ready =
    cents !== null && startsAt !== null && endsAt !== null && sku.trim() !== '';
  const edit = (apply: () => void) => {
    write.edited();
    apply();
  };

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const terms = {
      promoPriceMxnCents: cents as number,
      startsAt: startsAt as string,
      endsAt: endsAt as string,
    };
    const done = fill(texts.promoSaved, {
      sku: sku.trim(),
      price: formatMoney(terms.promoPriceMxnCents, 'MXN', locale),
    });
    if (current !== null) {
      const saved = await write.send((key) =>
        patchPromotion(current.id, terms, key)
      );
      if (saved !== null) onSaved(done);
      return;
    }
    const productId = await productIdOf(sku.trim());
    if (productId === null) {
      write.fail(texts.errors.PRODUCT_NOT_FOUND);
      return;
    }
    const saved = await write.send((key) =>
      createPromotion({ productId, ...terms }, key)
    );
    if (saved !== null) onSaved(done);
  }

  return (
    <form
      noValidate
      aria-label={current ? texts.edit : texts.newPromo}
      onSubmit={(event) => void submit(event)}
      className="flex max-w-md flex-col gap-4"
    >
      <WriteNotice
        write={write}
        dismissLabel={texts.dismiss}
        working={fill(texts.promoSaving, { sku: sku.trim() })}
      />
      <Guided words={words} name="sku">
        {(control) => (
          <input
            {...control}
            value={sku}
            readOnly={current !== null}
            maxLength={64}
            onChange={(event) => edit(() => setSku(event.target.value))}
            className={FIELD}
          />
        )}
      </Guided>
      <Guided words={words} name="promoPrice">
        {(control) => (
          <input
            {...control}
            inputMode="decimal"
            value={price}
            maxLength={12}
            onChange={(event) => edit(() => setPrice(event.target.value))}
            className={FIELD}
          />
        )}
      </Guided>
      <WindowFields
        words={words}
        window={window}
        onChange={(next) => edit(() => setWindow(next))}
      />
      <FormButtons
        texts={texts}
        busy={write.busy}
        ready={ready}
        onCancel={onCancel}
      />
    </form>
  );
}

/** The words of each choice of scope. */
const scopeNames = (
  texts: PricingTexts
): Readonly<Record<CouponScopeChoice, string>> => ({
  ORDER: texts.scopeOrder,
  PRODUCT: texts.scopeProduct,
  DISCIPLINE: texts.scopeDiscipline,
});

/** The choice of scope of a coupon that exists. */
function scopeOf(current: Coupon): CouponScopeChoice {
  if (current.scopeProductId !== null) return 'PRODUCT';
  return current.scopeDiscipline === null ? 'ORDER' : 'DISCIPLINE';
}

/** The draft of a coupon that exists, or of a new one. */
function draftOf(current: Coupon | null): CouponDraft {
  if (current === null) {
    return {
      code: '',
      discountType: 'PERCENT',
      value: '',
      minSubtotal: '0',
      maxDiscount: '',
      maxUses: '',
      maxUsesPerCustomer: '',
      scope: 'ORDER',
      scopeSku: '',
      scopeDiscipline: '',
    };
  }
  const pesos = (cents: number | null) =>
    cents === null ? '' : String(cents / 100);
  return {
    code: current.code,
    discountType: current.discountType,
    value:
      current.discountType === 'PERCENT'
        ? String(current.discountValue)
        : pesos(current.discountValue),
    minSubtotal: pesos(current.minSubtotalMxnCents),
    maxDiscount: pesos(current.maxDiscountMxnCents),
    maxUses: current.maxUses === null ? '' : String(current.maxUses),
    maxUsesPerCustomer:
      current.maxUsesPerCustomer === null
        ? ''
        : String(current.maxUsesPerCustomer),
    scope: scopeOf(current),
    scopeSku: current.scopeProductSku ?? '',
    scopeDiscipline: current.scopeDiscipline ?? '',
  };
}

/**
 * The scope of a draft as the API takes it, or null when no product has the SKU typed. Both
 * fields always travel, so choosing one clears the other. The SKU the coupon already had is not
 * looked up again: its product may be gone from the list and the coupon still be changed.
 */
async function scopeBodyOf(draft: CouponDraft, current: Coupon | null) {
  if (draft.scope !== 'PRODUCT') {
    return {
      scopeProductId: null,
      scopeDiscipline:
        draft.scope === 'DISCIPLINE' ? draft.scopeDiscipline : null,
    };
  }
  const sku = draft.scopeSku.trim();
  const scopeProductId =
    current !== null && sku === current.scopeProductSku
      ? current.scopeProductId
      : await productIdOf(sku);
  return scopeProductId === null
    ? null
    : { scopeProductId, scopeDiscipline: null };
}

/** What a saved coupon says: that it is ready, or that it has not started yet (FC 113 A2). */
function savedText(texts: PricingTexts, coupon: Coupon): string {
  return couponStateAt(coupon, Date.now()) === 'COUPON_STATE_SCHEDULED'
    ? fill(texts.couponScheduled, {
        code: coupon.code,
        date: shownTime(coupon.startsAt),
      })
    : fill(texts.couponSaved, { code: coupon.code });
}

/**
 * What a coupon covers (FC 113 T1.1): the whole order, one product by its SKU or one discipline.
 * Only the field of the choice is shown.
 */
function ScopeFields({
  words,
  draft,
  onChange,
}: Readonly<{
  words: Words;
  draft: CouponDraft;
  onChange: (
    field: 'scope' | 'scopeSku' | 'scopeDiscipline',
    value: string
  ) => void;
}>) {
  const { texts, disciplines } = words;
  const names = scopeNames(texts);
  return (
    <>
      <Guided words={words} name="scope">
        {(control) => (
          <select
            {...control}
            value={draft.scope}
            onChange={(event) => onChange('scope', event.target.value)}
            className={FIELD}
          >
            {COUPON_SCOPES.map((scope) => (
              <option key={scope} value={scope}>
                {names[scope]}
              </option>
            ))}
          </select>
        )}
      </Guided>
      {draft.scope === 'PRODUCT' && (
        <Guided words={words} name="scopeSku">
          {(control) => (
            <input
              {...control}
              value={draft.scopeSku}
              maxLength={64}
              onChange={(event) => onChange('scopeSku', event.target.value)}
              className={FIELD}
            />
          )}
        </Guided>
      )}
      {draft.scope === 'DISCIPLINE' && (
        <Guided words={words} name="scopeDiscipline">
          {(control) => (
            <select
              {...control}
              value={draft.scopeDiscipline}
              onChange={(event) =>
                onChange('scopeDiscipline', event.target.value)
              }
              className={FIELD}
            >
              <option value="">{texts.scopeDisciplineChoose}</option>
              {Object.entries(disciplines).map(([slug, name]) => (
                <option key={slug} value={slug}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </Guided>
      )}
    </>
  );
}

/** The form of a coupon, new or changed: every term, and the code only while it is new. */
function CouponForm({
  words,
  current,
  onSaved,
  onCancel,
}: Readonly<{
  words: Words;
  current: Coupon | null;
  onSaved: (text: string) => void;
  onCancel: () => void;
}>) {
  const { texts } = words;
  const write = useWrite(texts);
  const [draft, setDraft] = useState(() => draftOf(current));
  const [window, setWindow] = useState({
    startsAt: current ? utcToMexico(current.startsAt) : '',
    endsAt: current ? utcToMexico(current.endsAt) : '',
  });
  const terms = couponTermsOf(draft);
  const code = normalizeCouponCode(draft.code);
  const startsAt = mexicoToUtc(window.startsAt);
  const endsAt = mexicoToUtc(window.endsAt);
  const ready =
    terms !== null &&
    startsAt !== null &&
    endsAt !== null &&
    COUPON_CODE_PATTERN.test(code);
  const set = (field: keyof CouponDraft, value: string) => {
    write.edited();
    setDraft((before) => ({ ...before, [field]: value }));
  };

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const scope = await scopeBodyOf(draft, current);
    if (scope === null) {
      write.fail(texts.errors.PRODUCT_NOT_FOUND);
      return;
    }
    const body = {
      ...(terms as NonNullable<typeof terms>),
      ...scope,
      startsAt: startsAt as string,
      endsAt: endsAt as string,
    };
    const saved = await write.send((key) =>
      current === null
        ? createCoupon({ code, ...body }, key)
        : patchCoupon(current.id, body, key)
    );
    if (saved !== null) onSaved(savedText(texts, saved));
  }

  const text = (
    name:
      'value' | 'minSubtotal' | 'maxDiscount' | 'maxUses' | 'maxUsesPerCustomer'
  ) => (
    <Guided key={name} words={words} name={name}>
      {(control) => (
        <input
          {...control}
          inputMode="decimal"
          value={draft[name]}
          maxLength={12}
          onChange={(event) => set(name, event.target.value)}
          className={FIELD}
        />
      )}
    </Guided>
  );

  return (
    <form
      noValidate
      aria-label={current ? texts.edit : texts.newCoupon}
      onSubmit={(event) => void submit(event)}
      className="flex max-w-md flex-col gap-4"
    >
      <WriteNotice
        write={write}
        dismissLabel={texts.dismiss}
        working={fill(texts.couponSaving, { code })}
      />
      <Guided words={words} name="code">
        {(control) => (
          <input
            {...control}
            value={draft.code}
            readOnly={current !== null}
            maxLength={32}
            autoCapitalize="characters"
            onChange={(event) => set('code', event.target.value)}
            className={FIELD}
          />
        )}
      </Guided>
      <Guided words={words} name="type">
        {(control) => (
          <select
            {...control}
            value={draft.discountType}
            onChange={(event) => set('discountType', event.target.value)}
            className={FIELD}
          >
            {DISCOUNT_TYPES.map((type) => (
              <option key={type} value={type}>
                {type === 'PERCENT' ? texts.typePercent : texts.typeFixed}
              </option>
            ))}
          </select>
        )}
      </Guided>
      <ScopeFields words={words} draft={draft} onChange={set} />
      {text('value')}
      {text('minSubtotal')}
      {text('maxDiscount')}
      {text('maxUses')}
      {text('maxUsesPerCustomer')}
      <WindowFields
        words={words}
        window={window}
        onChange={(next) => {
          write.edited();
          setWindow(next);
        }}
      />
      <FormButtons
        texts={texts}
        busy={write.busy}
        ready={ready}
        onCancel={onCancel}
      />
    </form>
  );
}

/** One fact of a card: its name and its value. */
function Fact({ name, value }: Readonly<{ name: string; value: ReactNode }>) {
  return (
    <p>
      <span className="font-semibold">{name}: </span>
      {value}
    </p>
  );
}

/** Retires or reactivates an offer or a coupon, then reloads its list naming what changed. */
function ActiveToggle({
  texts,
  active,
  done,
  toggle,
  onDone,
}: Readonly<{
  texts: PricingTexts;
  active: boolean;
  done: string;
  toggle: (
    key: string
  ) => Promise<
    { ok: true; data: unknown } | { ok: false; reason: PricingFailure }
  >;
  onDone: (note: NoticeState) => void;
}>) {
  const write = useWrite(texts);
  return (
    <>
      <Button
        icon={active ? Archive : ArchiveRestore}
        type="button"
        disabled={write.busy}
        aria-busy={write.busy}
        onClick={() =>
          void write.send(toggle).then((saved) => {
            if (saved !== null) onDone({ tone: 'success', text: done });
          })
        }
        variant="link"
        className="self-start"
      >
        {active ? texts.retire : texts.reactivate}
      </Button>
      <WriteNotice
        write={write}
        dismissLabel={texts.dismiss}
        working={texts.toggling}
      />
    </>
  );
}

/** What a tab shows besides its list: the form being filled, if any. */
type Editing<Row> = { row: Row | null } | null;

/**
 * The state of one tab: its filter, its search on the server (FC 105 F2), its open page by cursor,
 * the form being filled and the note of the last change, which reloads the list.
 */
function useTab<Row>(
  words: Words,
  searchTexts: PricingTexts['searchPromotions'],
  ask: (filters: {
    activeOnly: boolean;
    q: string;
    lang: Locale;
    cursor: string | undefined;
  }) => ReturnType<typeof listPromotions | typeof listCoupons>
) {
  const [activeOnly, setActiveOnly] = useState(false);
  const [editing, setEditing] = useState<Editing<Row>>(null);
  const [note, setNote] = useState<NoticeState>(null);
  const stack = useCursorStack();
  const { search, query } = useServerSearch(searchTexts, stack.reset);
  const list = useListPage<Row, PricingFailure>(
    (cursor) =>
      ask({ activeOnly, q: query, lang: words.locale, cursor }) as Promise<
        | {
            ok: true;
            data: {
              items: Row[];
              nextCursor: string | null;
              truncated?: boolean;
            };
          }
        | { ok: false; reason: PricingFailure }
      >,
    stack,
    refusalsOf(words.texts),
    JSON.stringify([activeOnly, query])
  );
  return {
    activeOnly,
    search,
    query,
    stack,
    list,
    editing,
    note,
    edit: (row: Row | null) => setEditing({ row }),
    close: () => setEditing(null),
    filter: (next: boolean) => {
      stack.reset();
      setActiveOnly(next);
    },
    dismiss: () => setNote(null),
    done: (next: NoticeState) => {
      setEditing(null);
      setNote(next);
      list.reload();
    },
  };
}

/** The actions of a row of either list: edit it, and retire or reactivate it. */
function RowActions({
  texts,
  active,
  done,
  onEdit,
  toggle,
  onDone,
}: Readonly<{
  texts: PricingTexts;
  active: boolean;
  done: string;
  onEdit: () => void;
  toggle: (
    key: string
  ) => Promise<
    { ok: true; data: unknown } | { ok: false; reason: PricingFailure }
  >;
  onDone: (note: NoticeState) => void;
}>) {
  return (
    <span className="flex flex-wrap gap-3">
      <Button
        icon={Pencil}
        type="button"
        onClick={onEdit}
        variant="link"
        className="self-start"
      >
        {texts.edit}
      </Button>
      <ActiveToggle
        texts={texts}
        active={active}
        done={done}
        toggle={toggle}
        onDone={onDone}
      />
    </span>
  );
}

/**
 * One list of the console with what surrounds it: the note of the last change, the filter, «new»,
 * the state of the list, its cards and its pager.
 */
function TabFrame<Row extends { id: number; isActive: boolean }>({
  words,
  tab,
  canWrite,
  newLabel,
  empty,
  Facts,
  toggle,
  toggled,
}: Readonly<{
  words: Words;
  tab: ReturnType<typeof useTab<Row>>;
  canWrite: boolean;
  newLabel: string;
  empty: string;
  Facts: ComponentType<{ words: Words; row: Row }>;
  toggle: (
    row: Row,
    key: string
  ) => Promise<
    { ok: true; data: unknown } | { ok: false; reason: PricingFailure }
  >;
  /** What to say once a row was retired or reactivated, by name. */
  toggled: (row: Row) => string;
}>) {
  const { texts } = words;
  return (
    <section className="flex flex-col gap-4">
      {tab.note && (
        <ActionNotice
          tone={tab.note.tone}
          message={tab.note.text}
          dismissLabel={texts.dismiss}
          onDismiss={tab.dismiss}
        />
      )}
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={tab.activeOnly}
            onChange={(event) => tab.filter(event.target.checked)}
            className="size-6"
          />
          {texts.activeOnly}
        </label>
        {canWrite && (
          <Button
            icon={Plus}
            type="button"
            onClick={() => tab.edit(null)}
            variant="primary"
            className="self-start"
          >
            {newLabel}
          </Button>
        )}
      </div>
      <SearchBox search={tab.search} />
      <ListState
        loading={words.loading}
        empty={tab.query === '' ? empty : undefined}
        error={tab.list.error}
        page={tab.list.page}
      />
      {tab.query !== '' && tab.list.page?.items.length === 0 && (
        <output className="flex items-center gap-2 text-petroleo/80">
          <SearchX aria-hidden="true" focusable="false" size={18} />
          {tab.search.noMatches}
        </output>
      )}
      <ul
        aria-busy={tab.list.busy}
        className={`flex flex-col gap-4${tab.list.busy ? ' opacity-60' : ''}`}
      >
        {tab.list.page?.items.map((row) => (
          <li key={row.id} className="border-t border-petroleo/20 pt-3">
            <Facts words={words} row={row} />
            {canWrite && (
              <RowActions
                texts={texts}
                active={row.isActive}
                done={toggled(row)}
                onEdit={() => tab.edit(row)}
                toggle={(key) => toggle(row, key)}
                onDone={tab.done}
              />
            )}
          </li>
        ))}
      </ul>
      <CursorPager
        texts={words.pager}
        stack={tab.stack}
        nextCursor={tab.list.page?.nextCursor ?? null}
        truncated={tab.list.page?.truncated === true}
      />
    </section>
  );
}

/** An amount of a card, or a dash when there is none. */
const amountOf = (locale: Locale, cents: number | null) =>
  cents === null ? '—' : formatMoney(cents, 'MXN', locale);

/** The facts of an offer's card: its product, its price, the regular one and its window. */
function PromotionFacts({
  words,
  row,
}: Readonly<{ words: Words; row: Promotion }>) {
  const { texts, locale } = words;
  return (
    <>
      <Fact
        name={texts.skuLabel}
        value={
          <WithThumb sku={row.sku}>
            {`${row.sku} · ${locale === 'en' ? row.nameEn : row.nameEs}`}
          </WithThumb>
        }
      />
      <Fact
        name={texts.promoPriceLabel}
        value={amountOf(locale, row.promoPriceMxnCents)}
      />
      <p>
        {fill(texts.regularPrice, {
          price: amountOf(locale, row.regularPriceMxnCents),
        })}
      </p>
      <Fact name={texts.startsAtLabel} value={shownTime(row.startsAt)} />
      <Fact name={texts.endsAtLabel} value={shownTime(row.endsAt)} />
      <Fact
        name={texts.stateLabel}
        value={texts.states.promotion[row.isActive ? '1' : '0']}
      />
    </>
  );
}

/** What a coupon covers, as its card says it. */
function scopeText({ texts, disciplines }: Words, row: Coupon): string {
  if (row.scopeProductSku !== null) return `SKU ${row.scopeProductSku}`;
  if (row.scopeDiscipline === null) return texts.scopeOrder;
  // A discipline added to the store after this build has no name here yet: its slug stands in.
  return (
    (disciplines as Readonly<Record<string, string>>)[row.scopeDiscipline] ??
    row.scopeDiscipline
  );
}

/** The state of a coupon as its card says it: a scheduled one says when it starts. */
function stateText(texts: PricingTexts, row: Coupon, now: number): string {
  const state = couponStateAt(row, now);
  return state === 'COUPON_STATE_SCHEDULED'
    ? fill(texts.scheduledState, { date: shownTime(row.startsAt) })
    : texts.states.coupon[state];
}

/** The facts of a coupon's card: its code, its discount, its limits, its uses and its window. */
function CouponFacts({ words, row }: Readonly<{ words: Words; row: Coupon }>) {
  const { texts, locale } = words;
  const [now] = useState(() => Date.now());
  const money = (cents: number | null) => amountOf(locale, cents);
  return (
    <>
      <Fact name={texts.codeLabel} value={row.code} />
      <Fact
        name={texts.valueLabel}
        value={
          row.discountType === 'PERCENT'
            ? `${row.discountValue} % · ${texts.typePercent}`
            : `${money(row.discountValue)} · ${texts.typeFixed}`
        }
      />
      <Fact name={texts.scopeLabel} value={scopeText(words, row)} />
      <Fact
        name={texts.minSubtotalLabel}
        value={money(row.minSubtotalMxnCents)}
      />
      <Fact
        name={texts.maxDiscountLabel}
        value={money(row.maxDiscountMxnCents)}
      />
      <Fact
        name={texts.maxUsesLabel}
        value={`${row.usedCount} / ${row.maxUses ?? '∞'}`}
      />
      <Fact
        name={texts.maxUsesPerCustomerLabel}
        value={row.maxUsesPerCustomer ?? '∞'}
      />
      <Fact name={texts.startsAtLabel} value={shownTime(row.startsAt)} />
      <Fact name={texts.endsAtLabel} value={shownTime(row.endsAt)} />
      <Fact name={texts.stateLabel} value={stateText(texts, row, now)} />
    </>
  );
}

/** «Ofertas con vigencia»: every offer, newest first, by cursor. */
function PromotionsTab({
  words,
  canWrite,
}: Readonly<{ words: Words; canWrite: boolean }>) {
  const { texts } = words;
  const tab = useTab<Promotion>(words, texts.searchPromotions, listPromotions);

  if (tab.editing !== null) {
    return (
      <PromotionForm
        words={words}
        current={tab.editing.row}
        onSaved={(text) => tab.done({ tone: 'success', text })}
        onCancel={tab.close}
      />
    );
  }
  return (
    <TabFrame
      words={words}
      tab={tab}
      canWrite={canWrite}
      toggled={(row) =>
        fill(row.isActive ? texts.promoRetired : texts.promoReactivated, {
          sku: row.sku,
        })
      }
      newLabel={texts.newPromo}
      empty={texts.emptyPromos}
      toggle={(row, key) =>
        patchPromotion(row.id, { isActive: !row.isActive }, key)
      }
      Facts={PromotionFacts}
    />
  );
}

/** «Cupones»: every coupon, newest first, by cursor. */
function CouponsTab({
  words,
  canWrite,
}: Readonly<{ words: Words; canWrite: boolean }>) {
  const { texts } = words;
  const tab = useTab<Coupon>(words, texts.searchCoupons, listCoupons);

  if (tab.editing !== null) {
    return (
      <CouponForm
        words={words}
        current={tab.editing.row}
        onSaved={(text) => tab.done({ tone: 'success', text })}
        onCancel={tab.close}
      />
    );
  }
  return (
    <TabFrame
      words={words}
      tab={tab}
      canWrite={canWrite}
      toggled={(row) =>
        fill(row.isActive ? texts.couponRetired : texts.couponReactivated, {
          code: row.code,
        })
      }
      newLabel={texts.newCoupon}
      empty={texts.emptyCoupons}
      toggle={(row, key) =>
        patchCoupon(row.id, { isActive: !row.isActive }, key)
      }
      Facts={CouponFacts}
    />
  );
}

/** The two tabs of the console. */
const TABS = ['promotions', 'coupons'] as const;

/**
 * «Precios y promociones» of `/cuenta/promociones/` (FC 085 F1): scheduled offers per product and
 * discount coupons. Creating, changing and retiring are offered only with `pricing:write`, as a
 * convenience: the API decides. Times are typed and shown in Mexico City's time and sent in UTC
 * (T2.11).
 *
 * @param canWrite - Whether the account may change offers and coupons.
 * @param words - The texts (`account.pricing`, `account.cursorPager`, the word
 *   that introduces an example and the one shown while a list arrives) and the language of the
 *   page, for names and amounts.
 */
export function AccountPricingConsole({
  canWrite,
  ...words
}: Readonly<Words & { canWrite: boolean }>) {
  const { texts } = words;
  const [tab, setTab] = useState<(typeof TABS)[number]>('promotions');

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">{texts.title}</h2>
        <p className="text-petroleo/80">{texts.intro}</p>
      </div>
      <ConsoleTabs
        label={texts.title}
        prefix="pricing"
        tabs={TABS.map((name) => [name, texts.tabs[name]] as const)}
        open={tab}
        onOpen={setTab}
      >
        {tab === 'promotions' ? (
          <PromotionsTab words={words} canWrite={canWrite} />
        ) : (
          <CouponsTab words={words} canWrite={canWrite} />
        )}
      </ConsoleTabs>
    </div>
  );
}
