'use client';

import { useState } from 'react';
import type { Messages } from '@/app/i18n';
import type { OrderDetail } from '@/lib/account/orderTypes';
import {
  cancelAccountOrder,
  type CancelFailure,
} from '@/lib/api/accountClient';
import { fill } from '@/lib/catalog/format';
import { ActionNotice } from '../ui/ActionNotice';

/** `account.orders.cancel` texts. */
type CancelTexts = Messages['account']['orders']['cancel'];

/** Where the cancellation stands. */
type Stage =
  | { kind: 'idle' }
  | { kind: 'confirming' }
  | { kind: 'working' }
  | { kind: 'done' }
  | { kind: 'failed'; reason: CancelFailure };

/** The message of a refusal: the page names each code; anything else is generic. */
function failureText(texts: CancelTexts, reason: CancelFailure): string {
  return reason in texts.errors
    ? texts.errors[reason as keyof CancelTexts['errors']]
    : texts.errors.unknown;
}

const BUTTON =
  'tap-target self-start rounded-lg px-5 font-semibold disabled:opacity-60';

/**
 * The buyer cancels their own order while its payment is pending (FC 086 T2.5). The page asks
 * twice, inline, before anything is sent (no browser dialog); the API closes the charge at the
 * processor and only then cancels. One key belongs to this cancellation, so a retry after a
 * failure is the same request and can never cancel twice. While it is sent the notice says so; it
 * confirms by the order's number only after the API's 2xx, and a refusal stays until it is closed
 * (FC 100 T1.2).
 *
 * @param order - The order as loaded: the action shows only while it is PENDING_PAYMENT.
 * @param texts - `account.orders.cancel` texts.
 * @param onDone - Called once the order is cancelled, so it is read again.
 */
export function OrderCancelAction({
  order,
  texts,
  onDone,
}: Readonly<{
  order: OrderDetail;
  texts: CancelTexts;
  onDone: () => void;
}>) {
  const [stage, setStage] = useState<Stage>({ kind: 'idle' });
  const [key] = useState(() => crypto.randomUUID());
  const pending = order.status === 'PENDING_PAYMENT';
  if (!pending && stage.kind !== 'done') return null;

  async function cancel(): Promise<void> {
    setStage({ kind: 'working' });
    const result = await cancelAccountOrder(order.orderNumber, key);
    if (!result.ok) {
      setStage({ kind: 'failed', reason: result.reason });
      return;
    }
    setStage({ kind: 'done' });
    onDone();
  }

  const working = stage.kind === 'working';
  const asking = stage.kind === 'confirming' || working;
  const number = { number: order.orderNumber };
  const close = () => setStage({ kind: 'idle' });
  return (
    <section
      aria-label={texts.title}
      className="mt-4 flex max-w-xl flex-col gap-3 border-t border-petroleo/15 pt-4"
    >
      <h3 className="text-lg font-semibold">{texts.title}</h3>
      {stage.kind === 'done' ? (
        <ActionNotice
          tone="success"
          message={fill(texts.done, number)}
          dismissLabel={texts.dismiss}
          onDismiss={close}
          autoDismissMs={null}
        />
      ) : (
        <p className="text-sm text-petroleo/80">{texts.intro}</p>
      )}
      {working && (
        <ActionNotice
          tone="pending"
          message={fill(texts.cancelling, number)}
          dismissLabel={texts.dismiss}
          onDismiss={close}
        />
      )}
      {stage.kind === 'failed' && (
        <ActionNotice
          tone="error"
          message={failureText(texts, stage.reason)}
          dismissLabel={texts.dismiss}
          onDismiss={close}
        />
      )}
      {pending && !asking && stage.kind !== 'done' && (
        <button
          type="button"
          onClick={() => setStage({ kind: 'confirming' })}
          className={`${BUTTON} border border-red-800 text-red-800`}
        >
          {texts.button}
        </button>
      )}
      {asking && (
        <div className="flex flex-col gap-3">
          <p className="font-semibold">
            {fill(texts.confirmPrompt, { number: order.orderNumber })}
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={working}
              aria-busy={working}
              onClick={() => void cancel()}
              className={`${BUTTON} bg-red-800 text-marfil`}
            >
              {working ? texts.working : texts.confirm}
            </button>
            <button
              type="button"
              disabled={working}
              onClick={() => setStage({ kind: 'idle' })}
              className={`${BUTTON} border border-petroleo`}
            >
              {texts.keep}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
