'use client';

import { Printer } from 'lucide-react';
import type { Locale, Messages } from '@/app/i18n';
import { signedReceiptFolioOf } from '@/lib/account/returnRules';
import type { ReturnView } from '@/lib/account/returnTypes';
import { fill, formatMoney } from '@/lib/catalog/format';
import { Button } from '../ui/Button';
import { TextField } from '../ui/TextField';
import { when } from './AccountOrders';

/** What the operator types to pay a cancelled card back in cash. */
export interface ExceptionDraft {
  /** Whether the exception is asked for at all. */
  active: boolean;
  /** The reference of the refund the terminal refused first. */
  rejection: string;
  /** Why the exception is made. */
  reason: string;
}

/** Fewest characters of the terminal's refusal and of the reason, as the API asks (FC 126 T1.3 P). */
const MIN_REJECTION = 3;
const MIN_REASON = 10;

/**
 * Whether the operator typed enough to send the exception. The API decides again.
 *
 * @param draft - What was typed.
 * @returns True when the refusal and the reason are long enough.
 */
export function isDraftComplete(draft: ExceptionDraft): boolean {
  return (
    draft.rejection.trim().length >= MIN_REJECTION &&
    draft.reason.trim().length >= MIN_REASON
  );
}

/**
 * The proof of the exception as the API takes it, with the folio of the receipt of this return.
 *
 * @param item - The request being confirmed.
 * @param draft - What was typed.
 * @returns The fields to send with the confirmation.
 */
export function exceptionProofOf(item: ReturnView, draft: ExceptionDraft) {
  return {
    cancelledCardException: true,
    terminalRejectionRef: draft.rejection.trim(),
    exceptionReason: draft.reason.trim(),
    signedReceiptFolio: signedReceiptFolioOf(item.orderNumber, item.id),
  };
}

/**
 * Cash for a cancelled card (FC 126 T1.3), inside the confirmation of a refund: the refusal of the
 * terminal, the reason and the paper receipt the client signs, ready to print. The board shows it
 * only while the API says the exception may be offered, and the API asks for every proof again.
 * The receipt names the order and the amount, never the client: the client writes their name and
 * signs on the paper, which the store files.
 *
 * @param item - The request being confirmed.
 * @param texts - `account.returns.exception` texts.
 * @param locale - Language of the page, for the date and the amount.
 * @param exampleLabel - The word that introduces the example of a field.
 * @param idBase - Prefix of the ids of the fields.
 * @param draft - What was typed so far.
 * @param onChange - Called with the next draft.
 */
export function CancelledCardException({
  item,
  texts,
  locale,
  exampleLabel,
  idBase,
  draft,
  onChange,
}: Readonly<{
  item: ReturnView;
  texts: Messages['account']['returns']['exception'];
  locale: Locale;
  exampleLabel: string;
  idBase: string;
  draft: ExceptionDraft;
  onChange: (next: ExceptionDraft) => void;
}>) {
  const amount = formatMoney(item.refundMxnCents as number, 'MXN', locale);
  const receipt = [
    [texts.folio, signedReceiptFolioOf(item.orderNumber, item.id)],
    [texts.order, item.orderNumber],
    [texts.date, when(new Date().toISOString(), locale)],
    [texts.amount, amount],
    [texts.method, texts.cash],
    [texts.rejection, draft.rejection.trim()],
    [texts.reason, draft.reason.trim()],
  ];

  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={draft.active}
          onChange={(event) =>
            onChange({ ...draft, active: event.target.checked })
          }
        />
        {texts.toggle}
      </label>
      {draft.active && (
        <>
          <p className="text-sm text-petroleo/80">{texts.intro}</p>
          <TextField
            id={`${idBase}-rejection`}
            label={texts.rejection}
            {...texts.fields.rejection}
            exampleLabel={exampleLabel}
            input={{
              maxLength: 128,
              autoComplete: 'off',
              value: draft.rejection,
              onChange: (event) =>
                onChange({ ...draft, rejection: event.target.value }),
            }}
          />
          <TextField
            id={`${idBase}-reason`}
            label={texts.reason}
            {...texts.fields.reason}
            exampleLabel={exampleLabel}
            input={{
              maxLength: 300,
              autoComplete: 'off',
              value: draft.reason,
              onChange: (event) =>
                onChange({ ...draft, reason: event.target.value }),
            }}
          />
          <section
            data-print-document
            aria-label={texts.receiptTitle}
            className="flex flex-col gap-3 bg-white p-5 text-sm"
          >
            <h5 className="text-base font-semibold">{texts.receiptTitle}</h5>
            <dl className="flex flex-col gap-1">
              {receipt.map(([name, value]) => (
                <div key={name} className="flex flex-wrap gap-2">
                  <dt className="font-semibold">{name}:</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <p>{fill(texts.legend, { amount })}</p>
            <p className="mt-10 border-t border-petroleo pt-1">
              {texts.clientSignature}
            </p>
            <p className="mt-10 border-t border-petroleo pt-1">
              {texts.staffSignature}
            </p>
          </section>
          <Button
            icon={Printer}
            type="button"
            disabled={!isDraftComplete(draft)}
            onClick={() => globalThis.print()}
            variant="secondary"
            className="self-start"
          >
            {texts.print}
          </Button>
        </>
      )}
    </div>
  );
}
