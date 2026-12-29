'use client';

import {
  ArrowRight,
  Check,
  Plus,
  Receipt,
  SearchX,
  Store,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { type SubmitEvent, useEffect, useId, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import {
  boardActionsOf,
  showsManualReference,
} from '@/lib/account/returnRules';
import {
  type ProcessorErrorBody,
  RETURN_CHANNELS,
  type ReturnChannel,
  type ReturnView,
} from '@/lib/account/returnTypes';
import {
  confirmReturn,
  listReturns,
  prepareReturn,
  type RefundStepFailure,
  requestCounterReturn,
  type ReturnsFailure,
} from '@/lib/api/returnsClient';
import { listLocationDirectory } from '@/lib/api/locationsClient';
import { fill, formatMoney } from '@/lib/catalog/format';
import { WithThumb } from '../catalog/ProductThumb';
import { ActionNotice, type NoticeState } from '../ui/ActionNotice';
import { CursorPager, useCursorStack } from '../ui/CursorPager';
import { EmptyList, SearchBox, useServerSearch } from '../ui/DataTable';
import { Field } from '../ui/Field';
import { TextField } from '../ui/TextField';
import { when } from './AccountOrders';
import {
  CancelledCardException,
  type ExceptionDraft,
  exceptionProofOf,
  isDraftComplete,
} from './CancelledCardException';
import { Button } from '../ui/Button';
import {
  type ReachedStores,
  StorePicker,
  type StorePickerTexts,
  useReachedStores,
} from './StorePicker';

/** `account.returns` texts. */
export type ReturnsTexts = Messages['account']['returns'];

/** The stages of a request, in the order the filter offers them. */
const STAGES = ['REQUESTED', 'PREPARED', 'REFUNDING', 'REFUNDED'] as const;

/** The reasons of a return, in the order the lists offer them. */
const REASONS = ['DEFECT', 'NOT_AS_DESCRIBED', 'CHANGED_MIND'] as const;

/** What loading the board gave. */
type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; nextCursor: string | null; truncated: boolean }
  | { kind: 'failed'; reason: ReturnsFailure };

/** An amount in pesos as typed: digits with up to two decimals. */
const PESOS = /^\d+(\.\d{1,2})?$/;

/** The most a refund may be, in cents, as the API caps it. */
const MAX_CENTS = 100_000_000;

/** No exception asked, the way every confirmation starts. */
const NO_EXCEPTION: ExceptionDraft = {
  active: false,
  rejection: '',
  reason: '',
};

/** The reasons that take a defective piece back with the good ones (FC 126 P1). */
const FAULTS: ReadonlySet<ReturnView['reason']> = new Set([
  'DEFECT',
  'NOT_AS_DESCRIBED',
]);

/** The message of a refusal: the board names each code; anything else is generic. */
function failureText(texts: ReturnsTexts, reason: ReturnsFailure) {
  return reason in texts.errors
    ? texts.errors[reason as keyof ReturnsTexts['errors']]
    : texts.errors.unknown;
}

/**
 * What the processor said, in one line the operator can pass on (FC 109): the HTTP status (or that
 * no answer came), the processor's type and code and the step of the refund. Empty tokens read «—».
 *
 * @param texts - The board's texts.
 * @param said - The sanitized words of the processor.
 * @returns The line.
 */
function processorLine(texts: ReturnsTexts, said: ProcessorErrorBody): string {
  const words = texts.processorDetail;
  return fill(words.line, {
    status:
      said.httpStatus === null ? words.noAnswer : `HTTP ${said.httpStatus}`,
    type: said.type ?? '—',
    code: said.code ?? '—',
    step: words.steps[said.step],
  });
}

/**
 * The message of a failed step of a refund: the refusal by its code and, when the processor
 * failed, what it said.
 *
 * @param texts - The board's texts.
 * @param reason - Why the step failed.
 * @returns The message.
 */
function refundFailureText(
  texts: ReturnsTexts,
  reason: RefundStepFailure | ReturnsFailure
): string {
  if (typeof reason === 'string') return failureText(texts, reason);
  const text = failureText(texts, reason.code);
  return reason.processorError === null
    ? text
    : `${text} ${processorLine(texts, reason.processorError)}`;
}

/**
 * The cents of an amount typed in pesos.
 *
 * @param text - What was typed.
 * @returns Whole cents, or null when it is not an amount from 0.01 to the API's cap.
 */
function centsOf(text: string): number | null {
  const typed = text.trim();
  if (!PESOS.test(typed)) return null;
  const cents = Math.round(Number(typed) * 100);
  return cents >= 1 && cents <= MAX_CENTS ? cents : null;
}

/** How a counter sale is paid back, the way it was paid (FC 126 D9); nothing for an online order. */
function counterWayOf(item: ReturnView): 'CASH' | 'TERMINAL' | undefined {
  const way = item.expectedRefundMethod;
  return way === 'CASH' || way === 'TERMINAL' ? way : undefined;
}

/**
 * Whether a defective piece goes back to the shelf with the rest of a whole ticket (FC 126 P1), so
 * it has to be written off by hand.
 *
 * @param item - The request.
 * @param restock - What the operator ticks while preparing; afterwards the request says it.
 * @returns True when the reminder is shown.
 */
function needsWriteOff(item: ReturnView, restock: boolean): boolean {
  const returns = item.status === 'REQUESTED' ? restock : item.restock === true;
  return item.fullOrderOnly === true && FAULTS.has(item.reason) && returns;
}

/** The names of the active stores by their id; empty when the session may not read them (FC 131). */
type StoreNames = ReadonlyMap<number, string>;

/**
 * Which store the next step of a request belongs to when the session does not reach it, in words
 * (FC 131 T1.4): a refund on the terminal to the store that charged the sale, everything else to
 * the store that received the merchandise. Null when the step may be this person's.
 *
 * @param item - The request.
 * @param texts - The board's texts.
 * @param names - The names of the stores.
 * @param reaches - Whether the session reaches a store.
 * @returns What to say instead of the step, or null.
 */
function belongsElsewhere(
  item: ReturnView,
  texts: ReturnsTexts,
  names: StoreNames,
  reaches: ReachedStores['reaches']
): string | null {
  const onTerminal =
    item.status !== 'REQUESTED' &&
    item.expectedRefundMethod === 'TERMINAL' &&
    item.cancelledCardExceptionAllowed !== true;
  const owner = onTerminal ? item.orderLocationId : item.locationId;
  if (owner === undefined || reaches(owner)) return null;
  return fill(onTerminal ? texts.waitTerminal : texts.waitReceiver, {
    store: names.get(owner) ?? texts.otherStore,
  });
}

/** Which store received a return and which one sold the order, for a business with several. */
function StoresOf({
  item,
  texts,
  names,
}: Readonly<{ item: ReturnView; texts: ReturnsTexts; names: StoreNames }>) {
  const received = names.get(item.locationId ?? 0);
  const sold = names.get(item.orderLocationId ?? 0);
  if (names.size < 2 || received === undefined || sold === undefined) {
    return null;
  }
  return (
    <p className="flex flex-wrap gap-2 text-sm">
      {[
        [texts.receivedBy, received],
        [texts.soldBy, sold],
      ].map(([label, name]) => (
        <span
          key={label}
          className="rounded-full border border-petroleo/40 px-3 py-0.5"
        >
          <span className="font-semibold">{label}: </span>
          {name}
        </span>
      ))}
    </p>
  );
}

/**
 * One request of the board with the step its stage offers (FC 073 F1, T1.2a and T1.2b): «Preparar»
 * on a request just asked, «Confirmar» on a prepared one (and «Reintentar» when the processor did
 * not confirm it), nothing on a refunded one. The board does not know who prepared, so the
 * control dual is the API's: when the same person confirms, the refusal is explained.
 */
function ReturnCard({
  item,
  texts,
  locale,
  names,
  reaches,
  grants,
  onChanged,
}: Readonly<{
  item: ReturnView;
  texts: ReturnsTexts;
  locale: Locale;
  names: StoreNames;
  reaches: ReachedStores['reaches'];
  grants: { canPrepare: boolean; canConfirm: boolean };
  onChanged: (next: ReturnView) => void;
}>) {
  const base = useId();
  const [form, setForm] = useState<'prepare' | 'confirm' | null>(null);
  const [amount, setAmount] = useState('');
  // FC 142 T1.2: a final sale never goes back to the shelf by itself; the API refuses it too.
  const locked = item.restockForbidden === true;
  const [restock, setRestock] = useState(!locked);
  const [reference, setReference] = useState('');
  const [exception, setException] = useState(NO_EXCEPTION);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<NoticeState>(null);
  const number = { number: item.orderNumber };
  const actions = boardActionsOf(item.status, grants);
  // FC 126 D10: a sale charged on the terminal goes back whole, so its amount is not typed.
  const whole = item.fullOrderOnly ? item.orderTotalMxnCents : undefined;
  const cents = whole ?? centsOf(amount);
  const confirmLabel =
    actions.confirm === 'retry' ? texts.retry : texts.confirm;
  const stepLabel = actions.prepare ? texts.prepare : confirmLabel;
  const offered = actions.prepare || actions.confirm !== null;
  const elsewhere = offered
    ? belongsElsewhere(item, texts, names, reaches)
    : null;
  // FC 126 D9: the way is the one the order was paid with; only the exception swaps it for cash.
  const exceptional =
    item.cancelledCardExceptionAllowed === true && exception.active;
  const counterWay = exceptional ? 'CASH' : counterWayOf(item);
  // FC 109 T1.2: the reference of a refund made by hand, only where one exists.
  const manual = showsManualReference(
    item.counter,
    item.processor,
    counterWay ?? ''
  );

  /**
   * Runs one step: it says which order it works on while it runs, then how it went and, when it
   * applied, hands the request back. The confirmation names the amount the API recorded and stays
   * until it is closed, since it is money (FC 100 F1).
   */
  async function run(
    step: () => ReturnType<typeof prepareReturn>,
    working: string,
    done: string
  ): Promise<void> {
    setBusy(true);
    setNote({ tone: 'pending', text: fill(working, number) });
    const result = await step();
    setBusy(false);
    if (!result.ok) {
      setNote({ tone: 'error', text: refundFailureText(texts, result.reason) });
      return;
    }
    setForm(null);
    // A prepared or refunded request always carries its amount.
    const cents = result.data.refundMxnCents as number;
    setNote({
      tone: 'success',
      text: fill(done, {
        ...number,
        amount: formatMoney(cents, 'MXN', locale),
      }),
    });
    onChanged(result.data);
  }

  function prepare(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (cents === null) {
      setNote({ tone: 'error', text: texts.invalidAmount });
      return;
    }
    void run(
      () => prepareReturn(item.id, { refundMxnCents: cents, restock }),
      texts.preparing,
      texts.preparedDone
    );
  }

  function confirm(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const typed = reference.trim();
    if (exceptional && !isDraftComplete(exception)) {
      setNote({ tone: 'error', text: texts.errors.EXCEPTION_PROOF_REQUIRED });
      return;
    }
    void run(
      () =>
        confirmReturn(item.id, {
          ...(manual && typed !== '' ? { manualReference: typed } : {}),
          ...(counterWay === undefined ? {} : { refundMethod: counterWay }),
          ...(exceptional ? exceptionProofOf(item, exception) : {}),
        }),
      texts.confirming,
      texts.confirmedDone
    );
  }

  const writeOff = needsWriteOff(item, restock) && (
    <p className="rounded-xl border-2 border-amber-700 bg-amber-50 p-4">
      {texts.writeOffReminder}
    </p>
  );

  return (
    <li className="flex flex-col gap-3 rounded-xl border border-petroleo/20 bg-white/60 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg font-semibold">
          {fill(texts.order, { number: item.orderNumber })}
        </h3>
        <span className="rounded-full border border-petroleo/40 px-3 text-sm font-semibold">
          {texts.stages[item.status]}
        </span>
      </div>
      <p className="text-sm text-petroleo/80">
        {fill(texts.requestedAt, { date: when(item.createdAt, locale) })}
      </p>
      <p>
        <span className="font-semibold">{texts.reasonLabel}: </span>
        {texts.reasons[item.reason]}
      </p>
      <p>
        <span className="font-semibold">{texts.channelLabel}: </span>
        {texts.channels[item.counter ? 'pos' : 'online']}
      </p>
      <StoresOf item={item} texts={texts} names={names} />
      {item.comment && (
        <p>
          <span className="font-semibold">{texts.commentLabel}: </span>
          {item.comment}
        </p>
      )}
      <div>
        <p className="font-semibold">{texts.linesLabel}</p>
        <ul className="mt-1 flex flex-col gap-2">
          {item.items.map((line) => (
            <li key={line.sku}>
              <WithThumb sku={line.sku}>
                {fill(texts.line, { sku: line.sku, quantity: line.quantity })}
              </WithThumb>
            </li>
          ))}
        </ul>
      </div>
      {item.suggestedNetMxnCents != null && (
        <p>
          {fill(texts.suggestedNetLine, {
            amount: formatMoney(item.suggestedNetMxnCents, 'MXN', locale),
          })}
        </p>
      )}
      {item.refundMxnCents !== null && (
        <p>
          {fill(texts.refundLine, {
            amount: formatMoney(item.refundMxnCents, 'MXN', locale),
          })}{' '}
          {item.restock ? texts.restockYes : texts.restockNo}
        </p>
      )}
      {note && (
        <ActionNotice
          tone={note.tone}
          message={note.text}
          dismissLabel={texts.dismiss}
          onDismiss={() => setNote(null)}
          autoDismissMs={null}
        />
      )}
      {elsewhere !== null && <p>{elsewhere}</p>}
      {form === null && offered && elsewhere === null && (
        <Button
          icon={ArrowRight}
          type="button"
          onClick={() => {
            setNote(null);
            setForm(actions.prepare ? 'prepare' : 'confirm');
          }}
          variant="primary"
          className="self-start"
        >
          {stepLabel}
        </Button>
      )}
      {form === 'prepare' && (
        <form
          noValidate
          onSubmit={prepare}
          aria-label={fill(texts.prepareTitle, { number: item.orderNumber })}
          className="flex flex-col gap-3"
        >
          <h4 className="font-semibold">
            {fill(texts.prepareTitle, { number: item.orderNumber })}
          </h4>
          {whole === undefined ? (
            <TextField
              id={`${base}-amount`}
              label={texts.amount}
              {...texts.fields.amount}
              exampleLabel={texts.exampleLabel}
              input={{
                inputMode: 'decimal',
                autoComplete: 'off',
                value: amount,
                onChange: (event) => setAmount(event.target.value),
              }}
            />
          ) : (
            <p>
              {fill(texts.wholeAmount, {
                amount: formatMoney(whole, 'MXN', locale),
              })}
            </p>
          )}
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={restock}
              disabled={locked}
              aria-describedby={locked ? `${base}-restock` : undefined}
              onChange={(event) => setRestock(event.target.checked)}
            />
            {texts.restock}
          </label>
          {locked && (
            <p
              id={`${base}-restock`}
              className="rounded-xl border-2 border-amber-700 bg-amber-50 p-4"
            >
              {texts.restockForbidden}
            </p>
          )}
          {writeOff}
          <div className="flex flex-wrap gap-3">
            <Button
              icon={Receipt}
              type="submit"
              disabled={busy}
              variant="primary"
              className="self-start"
            >
              {busy ? texts.working : texts.prepare}
            </Button>
            <Button
              icon={X}
              type="button"
              onClick={() => setForm(null)}
              variant="secondary"
              className="self-start"
            >
              {texts.cancel}
            </Button>
          </div>
        </form>
      )}
      {form === 'confirm' && (
        <form
          noValidate
          onSubmit={confirm}
          aria-label={fill(texts.confirmTitle, { number: item.orderNumber })}
          className="flex flex-col gap-3"
        >
          <h4 className="font-semibold">
            {fill(texts.confirmTitle, { number: item.orderNumber })}
          </h4>
          <p>
            {fill(texts.confirmSummary, {
              // A request being confirmed was prepared, so it always has its amount.
              amount: formatMoney(item.refundMxnCents as number, 'MXN', locale),
            })}
          </p>
          {item.status === 'REFUNDING' && <p>{texts.retryNote}</p>}
          {writeOff}
          {counterWay !== undefined && (
            <p>
              <span className="font-semibold">{texts.refundMethod}: </span>
              {counterWay === 'CASH' ? texts.refundCash : texts.refundTerminal}
            </p>
          )}
          {item.cancelledCardExceptionAllowed === true && (
            <CancelledCardException
              item={item}
              texts={texts.exception}
              locale={locale}
              exampleLabel={texts.exampleLabel}
              idBase={`${base}-exception`}
              draft={exception}
              onChange={setException}
            />
          )}
          {manual && !item.counter && (
            <p className="text-sm text-petroleo/80">{texts.manualNote}</p>
          )}
          {manual && (
            <TextField
              id={`${base}-reference`}
              label={
                item.counter ? texts.terminalReference : texts.manualReference
              }
              {...texts.fields.manualReference}
              exampleLabel={texts.exampleLabel}
              input={{
                maxLength: 128,
                autoComplete: 'off',
                value: reference,
                onChange: (event) => setReference(event.target.value),
              }}
            />
          )}
          <div className="flex flex-wrap gap-3">
            <Button
              icon={Check}
              type="submit"
              disabled={busy}
              variant="primary"
              className="self-start"
            >
              {busy ? texts.working : texts.confirm}
            </Button>
            <Button
              icon={X}
              type="button"
              onClick={() => setForm(null)}
              variant="secondary"
              className="self-start"
            >
              {texts.cancel}
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}

/** One product being returned, as typed; `key` tells the rows apart. */
interface ReturnedDraft {
  key: number;
  sku: string;
  units: string;
}

/** The empty row the counter form starts with. */
const FIRST_ROW: ReturnedDraft = { key: 1, sku: '', units: '1' };

/**
 * The staff asks for the return of a counter sale (FC 076 F3): the order of the receipt, its
 * products with their units and the reason. A sale charged on the terminal only goes back whole
 * (FC 126 D10), so the form takes as many products as the receipt has. The request then follows
 * the board like any other. The merchandise may be of an order of any store, or of the online one:
 * the store that receives it is the one chosen here (FC 131).
 */
function CounterReturn({
  texts,
  storeTexts,
  stores,
  onCreated,
}: Readonly<{
  texts: ReturnsTexts;
  storeTexts: StorePickerTexts;
  stores: ReachedStores['stores'];
  onCreated: () => void;
}>) {
  const base = useId();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<number>();
  const store = stores.length === 1 ? stores[0].id : picked;
  const [orderNumber, setOrderNumber] = useState('');
  const [rows, setRows] = useState([FIRST_ROW]);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState<NoticeState>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const why = REASONS.find((name) => name === reason);
    const items = rows.map((row) => ({
      sku: row.sku.trim(),
      quantity: Number(row.units),
    }));
    if (
      why === undefined ||
      items.some(
        (item) => !Number.isInteger(item.quantity) || item.quantity < 1
      )
    ) {
      setNote({ tone: 'error', text: texts.counterInvalid });
      return;
    }
    if (stores.length > 1 && store === undefined) {
      setNote({ tone: 'error', text: texts.receivingRequired });
      return;
    }
    const number = { number: orderNumber.trim() };
    setBusy(true);
    setNote({ tone: 'pending', text: fill(texts.counterCreating, number) });
    const result = await requestCounterReturn({
      orderNumber: number.number,
      items,
      reason: why,
      ...(store === undefined ? {} : { locationId: store }),
    });
    setBusy(false);
    if (!result.ok) {
      setNote({ tone: 'error', text: failureText(texts, result.reason) });
      return;
    }
    setOrderNumber('');
    setRows([FIRST_ROW]);
    setReason('');
    setNote({ tone: 'success', text: fill(texts.counterDone, number) });
    onCreated();
  }

  /** Changes one row, leaving the others as they are. */
  const change = (key: number, next: Partial<ReturnedDraft>) =>
    setRows((now) =>
      now.map((row) => (row.key === key ? { ...row, ...next } : row))
    );

  const field = (
    key: 'counterOrder' | 'counterSku' | 'counterUnits',
    value: string,
    onChange: (next: string) => void,
    position = 1
  ) => (
    <TextField
      id={`${base}-${key}-${position}`}
      label={position === 1 ? texts[key] : `${texts[key]} (${position})`}
      {...texts.fields[key]}
      exampleLabel={texts.exampleLabel}
      input={{
        autoComplete: 'off',
        value,
        onChange: (event) => onChange(event.target.value),
      }}
    />
  );

  return (
    <div className="flex max-w-md flex-col gap-3">
      {note && (
        <ActionNotice
          tone={note.tone}
          message={note.text}
          dismissLabel={texts.dismiss}
          onDismiss={() => setNote(null)}
          autoDismissMs={null}
        />
      )}
      {open ? (
        <form
          noValidate
          onSubmit={(event) => void submit(event)}
          aria-label={texts.counterTitle}
          className="flex flex-col gap-3"
        >
          <h3 className="font-semibold">{texts.counterTitle}</h3>
          <StorePicker
            texts={storeTexts}
            exampleLabel={texts.exampleLabel}
            stores={stores}
            value={store}
            onChange={setPicked}
            label={texts.receivingStore}
          />
          {field('counterOrder', orderNumber, setOrderNumber)}
          {rows.map((row, index) => (
            <div key={row.key} className="flex flex-col gap-3">
              {field(
                'counterSku',
                row.sku,
                (sku) => change(row.key, { sku }),
                index + 1
              )}
              {field(
                'counterUnits',
                row.units,
                (units) => change(row.key, { units }),
                index + 1
              )}
              {index > 0 && (
                <Button
                  icon={Trash2}
                  type="button"
                  variant="link"
                  onClick={() =>
                    setRows((now) => now.filter((other) => other !== row))
                  }
                >
                  {fill(texts.counterRemove, { number: index + 1 })}
                </Button>
              )}
            </div>
          ))}
          <p className="text-sm text-petroleo/80">{texts.counterWholeNote}</p>
          <Button
            icon={Plus}
            type="button"
            variant="secondary"
            className="self-start"
            onClick={() =>
              setRows((now) => [
                ...now,
                {
                  ...FIRST_ROW,
                  key: Math.max(...now.map((row) => row.key)) + 1,
                },
              ])
            }
          >
            {texts.counterAdd}
          </Button>
          <Field
            id={`${base}-reason`}
            label={texts.reasonLabel}
            {...texts.fields.counterReason}
            exampleLabel={texts.exampleLabel}
          >
            {(control) => (
              <select
                {...control}
                className="min-h-11 rounded-md border border-petroleo/30 bg-white px-3"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              >
                <option value="">{texts.refundMethodChoose}</option>
                {REASONS.map((name) => (
                  <option key={name} value={name}>
                    {texts.reasons[name]}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <div className="flex flex-wrap gap-3">
            <Button
              icon={Undo2}
              type="submit"
              disabled={busy}
              variant="primary"
              className="self-start"
            >
              {texts.counterSubmit}
            </Button>
            <Button
              icon={X}
              type="button"
              onClick={() => setOpen(false)}
              variant="secondary"
              className="self-start"
            >
              {texts.cancel}
            </Button>
          </div>
        </form>
      ) : (
        <Button
          icon={Store}
          type="button"
          onClick={() => setOpen(true)}
          variant="secondary"
          className="self-start"
        >
          {texts.counterTitle}
        </Button>
      )}
    </div>
  );
}

/**
 * The board of returns of `{area}devoluciones/` (FC 073 F1, K-80 second part): shown only to an
 * account with `returns:view`, and only as a convenience, since the API refuses everyone else.
 * It lists the requests a page at a time, newest first, every stage and channel or just one (the channel since FC 105 F3b), and offers each its step to
 * whoever holds the permission: one person prepares the refund (the amount, and whether the
 * pieces go back to the inventory) and another confirms it. A refund made by hand at Mercado Pago
 * is confirmed with its reference. With several stores it says which one received each return and
 * which one sold it, and offers a step only to whoever works where it is taken (FC 131); without
 * the names of the stores the board works the same and leaves them out.
 *
 * @param texts - `account.returns` texts.
 * @param storeTexts - `account.locations.picker` texts.
 * @param pager - The words of «Anterior» and «Siguiente» (`account.cursorPager`).
 * @param locale - Language of the page, for the dates and the amounts.
 * @param canPrepare - The session holds `returns:prepare`.
 * @param canConfirm - The session holds `returns:confirm`.
 */
export function ReturnsConsole({
  texts,
  storeTexts,
  pager,
  locale,
  canPrepare,
  canConfirm,
}: Readonly<{
  texts: ReturnsTexts;
  storeTexts: StorePickerTexts;
  pager: Messages['account']['cursorPager'];
  locale: Locale;
  canPrepare: boolean;
  canConfirm: boolean;
}>) {
  const filterId = useId();
  const channelId = useId();
  const [stage, setStage] = useState<ReturnView['status'] | ''>('');
  const [channel, setChannel] = useState<ReturnChannel | ''>('');
  const stack = useCursorStack();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [items, setItems] = useState<ReturnView[]>([]);
  // A counter request just created asks the board to be read again.
  const [reload, setReload] = useState(0);
  // A new page keeps the one shown, dimmed, until it arrives (FC 105 F2).
  const [busy, setBusy] = useState(true);
  const { search, query } = useServerSearch(texts.search, stack.reset);
  const { cursor } = stack;
  const { stores, reaches } = useReachedStores();
  const [store, setStore] = useState<number>();
  const [names, setNames] = useState<StoreNames>(new Map());

  useEffect(() => {
    let current = true;
    void listLocationDirectory().then((result) => {
      if (!current || !result.ok) return;
      setNames(new Map(result.data.items.map(({ id, name }) => [id, name])));
    });
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    let current = true;
    setBusy(true);
    void listReturns({
      status: stage === '' ? undefined : stage,
      channel: channel === '' ? undefined : channel,
      locationId: store,
      q: query,
      lang: locale,
      cursor,
    }).then((result) => {
      if (!current) return;
      setBusy(false);
      if (result.ok) {
        setItems(result.data.items);
        setLoad({
          kind: 'ready',
          nextCursor: result.data.nextCursor,
          truncated: result.data.truncated === true,
        });
      } else {
        setLoad({ kind: 'failed', reason: result.reason });
      }
    });
    return () => {
      current = false;
    };
  }, [stage, channel, store, query, locale, cursor, reload]);

  /** Shows a request as the API answered it after a step. */
  function replace(next: ReturnView) {
    setItems((now) => now.map((item) => (item.id === next.id ? next : item)));
  }

  return (
    <section aria-label={texts.title} className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold">{texts.title}</h2>
      <p className="text-petroleo/80">{texts.intro}</p>
      {canPrepare && (
        <CounterReturn
          texts={texts}
          storeTexts={storeTexts}
          stores={stores}
          onCreated={() => {
            // The new request is the newest: the board starts again from its first page.
            stack.reset();
            setReload((count) => count + 1);
          }}
        />
      )}
      <StorePicker
        texts={storeTexts}
        exampleLabel={texts.exampleLabel}
        stores={stores}
        value={store}
        onChange={(chosen) => {
          setStore(chosen);
          stack.reset();
        }}
        every
      />
      <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <Field
          id={filterId}
          label={texts.filterLabel}
          {...texts.fields.filter}
          exampleLabel={texts.exampleLabel}
        >
          {(control) => (
            <select
              {...control}
              value={stage}
              onChange={(event) => {
                setStage(event.target.value as ReturnView['status'] | '');
                stack.reset();
              }}
              className="min-h-11 rounded-md border border-petroleo/30 bg-white px-3"
            >
              <option value="">{texts.filterAll}</option>
              {STAGES.map((name) => (
                <option key={name} value={name}>
                  {texts.stages[name]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field
          id={channelId}
          label={texts.channelLabel}
          {...texts.fields.channel}
          exampleLabel={texts.exampleLabel}
        >
          {(control) => (
            <select
              {...control}
              value={channel}
              onChange={(event) => {
                setChannel(event.target.value as ReturnChannel | '');
                stack.reset();
              }}
              className="min-h-11 rounded-md border border-petroleo/30 bg-white px-3"
            >
              <option value="">{texts.channelAll}</option>
              {RETURN_CHANNELS.map((name) => (
                <option key={name} value={name}>
                  {texts.channels[name]}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      {load.kind === 'loading' && (
        <output className="block">{texts.loading}</output>
      )}
      {load.kind === 'failed' && (
        <output className="block text-red-800">
          {failureText(texts, load.reason)}
        </output>
      )}
      <SearchBox search={search} />
      {load.kind === 'ready' && items.length === 0 && query === '' && (
        <EmptyList>
          <p>{texts.empty}</p>
        </EmptyList>
      )}
      {load.kind === 'ready' && items.length === 0 && query !== '' && (
        <output className="flex items-center gap-2 text-petroleo/80">
          <SearchX aria-hidden="true" focusable="false" size={18} />
          {search.noMatches}
        </output>
      )}
      {load.kind === 'ready' && (
        <>
          <ul
            aria-busy={busy}
            className={`flex flex-col gap-4${busy ? ' opacity-60' : ''}`}
          >
            {items.map((item) => (
              <ReturnCard
                key={item.id}
                item={item}
                texts={texts}
                locale={locale}
                names={names}
                reaches={reaches}
                grants={{ canPrepare, canConfirm }}
                onChanged={replace}
              />
            ))}
          </ul>
          <CursorPager
            texts={pager}
            stack={stack}
            nextCursor={load.nextCursor}
            truncated={load.truncated}
          />
        </>
      )}
    </section>
  );
}
