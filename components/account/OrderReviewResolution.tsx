'use client';

import { useId, useState } from 'react';
import type { ResolveReviewRequest } from '@/lib/account/fulfillmentTypes';
import type { OrderDetail } from '@/lib/account/orderTypes';
import { resolveOrderReview } from '@/lib/api/fulfillmentClient';
import { fill } from '@/lib/catalog/format';
import { TextField } from '../ui/TextField';
import {
  BUTTON,
  failureText,
  type FulfillmentTexts,
  type Note,
} from './OrderFulfillment';

/** The two ways an operator settles a review. */
type Resolution = ResolveReviewRequest['resolution'];

/** The bounds of the note, as the API checks them (`resolveReviewRequestSchema`). */
const NOTE_MIN = 5;
const NOTE_MAX = 300;

/** A fresh key for each decision, so a retry of one decision is the same request. */
function freshKeys(): Record<Resolution, string> {
  return {
    approve_paid: crypto.randomUUID(),
    prepare_refund: crypto.randomUUID(),
  };
}

/**
 * Settles an order in review in the panel (FC 086 T2.6): an operator with `orders:manage`
 * approves it as paid (stock leaves, the buyer is told) or, with `returns:prepare` too, prepares
 * its refund for a second operator to confirm in Returns (four eyes). Both decisions need a short
 * note for the audit trail. Each decision keeps its key until it applies, so a retry after a
 * failure can never apply it twice.
 *
 * @param order - The order as loaded: the block shows only while it is NEEDS_REVIEW.
 * @param texts - `account.fulfillment` texts (`review` and the shared `errors`).
 * @param exampleLabel - The word that introduces the example of a field.
 * @param canPrepareRefund - Whether the account holds `returns:prepare`.
 * @param onDone - Called after a decision applied, so the order is read again.
 */
export function OrderReviewResolution({
  order,
  texts,
  exampleLabel,
  canPrepareRefund,
  onDone,
}: Readonly<{
  order: OrderDetail;
  texts: FulfillmentTexts;
  exampleLabel: string;
  canPrepareRefund: boolean;
  onDone: () => void;
}>) {
  const base = useId();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<Resolution | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [keys, setKeys] = useState(freshKeys);
  if (order.status !== 'NEEDS_REVIEW' && note?.kind !== 'ok') return null;

  async function decide(resolution: Resolution): Promise<void> {
    setBusy(resolution);
    const result = await resolveOrderReview(
      order.orderNumber,
      { resolution, note: text.trim() },
      keys[resolution]
    );
    setBusy(null);
    if (!result.ok) {
      setNote({ kind: 'error', text: failureText(texts, result.reason) });
      return;
    }
    setKeys(freshKeys());
    setNote({
      kind: 'ok',
      text:
        result.data.status === 'PAID'
          ? texts.review.donePaid
          : fill(texts.review.doneRefundPrepared, { id: result.data.returnId }),
    });
    onDone();
  }

  const ready = text.trim().length >= NOTE_MIN && busy === null;
  const open = order.status === 'NEEDS_REVIEW';
  return (
    <section
      aria-label={texts.review.title}
      className="mt-4 flex max-w-xl flex-col gap-4 border-t border-petroleo/15 pt-4"
    >
      <h3 className="text-lg font-semibold">{texts.review.title}</h3>
      <p className="text-sm text-petroleo/80">{texts.review.intro}</p>
      {note && (
        <output
          className={`block ${note.kind === 'error' ? 'text-red-800' : ''}`}
        >
          {note.text}
        </output>
      )}
      {open && (
        <>
          <TextField
            id={`${base}-note`}
            label={texts.review.noteLabel}
            {...texts.review.noteField}
            exampleLabel={exampleLabel}
            input={{
              maxLength: NOTE_MAX,
              autoComplete: 'off',
              value: text,
              onChange: (event) => setText(event.target.value),
            }}
          />
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={!ready}
              aria-busy={busy === 'approve_paid'}
              onClick={() => void decide('approve_paid')}
              className={BUTTON}
            >
              {busy === 'approve_paid'
                ? texts.working
                : texts.review.approvePaid}
            </button>
            {canPrepareRefund && (
              <button
                type="button"
                disabled={!ready}
                aria-busy={busy === 'prepare_refund'}
                onClick={() => void decide('prepare_refund')}
                className={`${BUTTON} border border-petroleo bg-transparent text-petroleo`}
              >
                {busy === 'prepare_refund'
                  ? texts.working
                  : texts.review.prepareRefund}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
